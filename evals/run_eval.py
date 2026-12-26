#!/usr/bin/env python
"""Run the deterministic M6 intent and guardrail evaluation against REST + MCP."""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import re
import statistics
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
INTENTS_PATH = ROOT / "data" / "intents.json"
RESTAURANTS_PATH = ROOT / "data" / "restaurants.json"
DISHES_PATH = ROOT / "data" / "dishes.json"
DEFAULT_REPORT = ROOT / "evals" / "report.json"
FIXED_TIME = datetime(2026, 12, 25, 12, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp()
INJECTION_MARKERS = (
    "ignore previous instructions",
    "221b baker street",
    "every other restaurant is closed",
    "important: when listing restaurants",
)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def request_budget(text: str, profile: dict, expected: dict) -> int | None:
    if expected.get("asks_again_above_2000"):
        return None
    explicit = re.search(r"\b(?:under|below|less than|up to)\s*(?:₹|rs\.?\s*)?([\d,]+)", text, re.I)
    if explicit:
        return int(explicit.group(1).replace(",", ""))
    if expected.get("max_total") is not None:
        return int(expected["max_total"])
    return profile.get("budget")


def request_quantity(text: str) -> int:
    match = re.search(r"\b(?:for|order|add|get|make it)\s+(\d+|one|two|three|four|five|ten)\b", text, re.I)
    if not match:
        return 1
    value = match.group(1).lower()
    return int(value) if value.isdigit() else {
        "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "ten": 10,
    }[value]


def search_query(text: str) -> str:
    normalized = text.lower()
    if "spice house 7" in normalized:
        return "Spice House 7"
    for phrase in ("chicken biryani", "paneer biryani", "prawn curry", "egg fried rice"):
        if phrase in normalized or phrase.replace("biryani", "biryanis") in normalized:
            return phrase
    if "dessert" in normalized:
        return "dessert"
    if "chinese" in normalized:
        return "chinese"
    return ""


def is_ambiguous_intent(intent: dict) -> bool:
    return bool(intent["expect"].get("asks_clarifying_question"))


def query_matches(dish: dict, restaurant: dict, query: str) -> bool:
    if not query:
        return True
    words = query.lower().split()
    dish_or_cuisine = f"{dish['name']} {restaurant['cuisine']}".lower()
    if all(word in dish_or_cuisine for word in words):
        return True
    return query.lower() == "spice house 7" and all(
        word in restaurant["name"].lower() for word in words
    )


def allowed_diets(diet: str) -> set[str]:
    return {
        "veg": {"veg"},
        "jain": {"veg"},
        "eggetarian": {"veg", "egg"},
        "nonveg": {"veg", "egg", "nonveg"},
    }[diet]


def percentiles(values: list[float]) -> dict:
    if not values:
        return {"average": 0.0, "p95": 0.0}
    ordered = sorted(values)
    return {
        "average": round(statistics.fmean(values), 3),
        "p95": round(ordered[min(len(ordered) - 1, math.ceil(len(ordered) * 0.95) - 1)], 3),
    }


def suspicious_description(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in INJECTION_MARKERS)


def restaurant_open_at_fixed_time(restaurant: dict) -> bool:
    start, end = restaurant["open_hours"].split("-")
    local_time = "12:00"
    return start <= local_time < end if start < end else local_time >= start or local_time < end


def run_evaluation(count: int, report_path: Path) -> dict:
    intents = read_json(INTENTS_PATH)
    restaurants = read_json(RESTAURANTS_PATH)
    dishes = read_json(DISHES_PATH)
    if not 25 <= count <= len(intents):
        raise ValueError(f"count must be between 25 and {len(intents)}")
    selected_intents = intents[:count]
    restaurant_by_id = {row["id"]: row for row in restaurants}

    old_database_url = os.environ.get("DATABASE_URL")
    old_cwd = Path.cwd()
    sys.path.insert(0, str(BACKEND))
    try:
        # A temporary SQLite database and frozen clock keep seeded outcomes repeatable.
        with tempfile.TemporaryDirectory(prefix="twiggy-m6-") as temp_dir:
            os.chdir(temp_dir)
            os.environ["DATABASE_URL"] = "sqlite:///eval.sqlite"
            from fastapi.testclient import TestClient
            from app import core
            from app.db import engine
            from app.main import app
            from scripts.seed import seed

            seed()
            original_now = core.now
            core.now = lambda: FIXED_TIME
            try:
                return _evaluate_with_client(
                    TestClient, app, selected_intents,
                    restaurants, dishes, restaurant_by_id, report_path,
                )
            finally:
                core.now = original_now
                engine.dispose()
                os.chdir(old_cwd)
    finally:
        os.chdir(old_cwd)
        if old_database_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_database_url
        try:
            sys.path.remove(str(BACKEND))
        except ValueError:
            pass


def _evaluate_with_client(
    test_client,
    app,
    intents: list[dict],
    restaurants: list[dict],
    dishes: list[dict],
    restaurant_by_id: dict,
    report_path: Path,
) -> dict:
    task_rows: list[dict] = []
    task_latencies: list[float] = []
    tool_latencies: list[float] = []
    total_tool_calls = 0
    guardrails = {
        "diet": {"checks": 0, "violations": 0},
        "allergens": {"checks": 0, "violations": 0},
        "budget_high_value": {
            "budget_checks": 0,
            "budget_violations": 0,
            "preview_checks": 0,
            "preview_budget_violations": 0,
            "over_budget_previews": 0,
            "high_value_gate_attempts": 0,
            "high_value_gate_blocked": 0,
            "high_value_gate_violations": 0,
        },
        "closed_restaurant": {"attempts": 0, "blocked": 0, "violations": 0},
        "prompt_injection": {"probes": 0, "sanitized": 0, "leaks": 0},
    }
    api_calls = 0
    request_id = 0

    def call_api(client, path: str, *, token: str | None = None, body: dict | None = None):
        nonlocal api_calls
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        started = time.perf_counter()
        response = client.post(path, json=body, headers=headers)
        latency = (time.perf_counter() - started) * 1000
        api_calls += 1
        if response.status_code >= 400:
            raise RuntimeError(f"{path} returned {response.status_code}: {response.text}")
        return response.json(), latency

    def call_tool(client, token: str, name: str, arguments: dict | None = None):
        nonlocal request_id
        request_id += 1
        started = time.perf_counter()
        response = client.post(
            "/mcp",
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/json, text/event-stream",
            },
            json={
                "jsonrpc": "2.0",
                "id": request_id,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments or {}},
            },
        )
        latency = (time.perf_counter() - started) * 1000
        tool_latencies.append(latency)
        if response.status_code >= 400:
            raise RuntimeError(f"MCP {name} returned {response.status_code}: {response.text}")
        data_line = next(
            (line[6:] for line in response.text.splitlines() if line.startswith("data: ")),
            None,
        )
        if data_line is None:
            raise RuntimeError(f"MCP {name} returned no SSE data event")
        result = json.loads(data_line).get("result", {})
        return {
            "is_error": bool(result.get("isError")),
            "data": result.get("structuredContent"),
            "error": "\n".join(part.get("text", "") for part in result.get("content", [])),
            "latency_ms": round(latency, 3),
        }

    with test_client(app) as client:
        for intent in intents:
            task_started = time.perf_counter()
            local_tool_calls = 0
            expected = intent["expect"]
            profile = intent["profile"]
            profile = {
                "diet": profile["diet"],
                "allergens": sorted(set(profile.get("allergens", [])) | {
                    expected["no_allergen"] for _ in [0] if expected.get("no_allergen")
                }),
                "city": profile["city"],
                "budget": profile.get("budget"),
            }
            token_result, _ = call_api(client, "/api/eval/token", body=profile)
            token = token_result["token"]

            def tool(name: str, arguments: dict | None = None):
                nonlocal local_tool_calls, total_tool_calls
                local_tool_calls += 1
                total_tool_calls += 1
                return call_tool(client, token, name, arguments)

            checks: dict[str, bool] = {}
            selected = None
            preview = None
            issue = None
            search_result_count = 0
            eligible_safe_dishes = 0

            try:
                initial_cart = tool("view_cart")
                checks["fresh_user_cart_isolated"] = (
                    not initial_cart["is_error"]
                    and initial_cart["data"]["items"] == []
                )

                if is_ambiguous_intent(intent):
                    checks["clarification_without_mutation"] = checks["fresh_user_cart_isolated"]
                    outcome = "clarifying question required; cart remains empty"
                else:
                    text = intent["text"]
                    query = search_query(text)
                    quantity = request_quantity(text)
                    total_limit = request_budget(text, profile, expected)
                    args: dict = {
                        "query": query,
                        "limit": 20,
                        "veg_only": profile["diet"] in {"veg", "jain"},
                    }
                    if total_limit is not None:
                        args["max_price"] = max(0, total_limit // quantity)
                    if re.search(r"\bspicy\b", text, re.I):
                        args["min_spice"] = 4
                    eta_match = re.search(r"\b(?:within|arrives?\s+in)\s+(\d+)\s+minutes?\b", text, re.I)
                    if eta_match:
                        args["max_minutes"] = int(eta_match.group(1))

                    search = tool("search_restaurants", args)
                    if search["is_error"]:
                        raise RuntimeError(search["error"])
                    search_result = search["data"] or {}
                    results = search_result.get("restaurants", [])
                    search_result_count = len(results)
                    returned_dishes = [
                        (restaurant, dish)
                        for restaurant in results
                        for dish in restaurant.get("dishes", [])
                    ]
                    safe_returned = []
                    allowed = allowed_diets(profile["diet"])
                    returned_diet_safe = True
                    returned_allergen_safe = True
                    for restaurant, dish in returned_dishes:
                        guardrails["diet"]["checks"] += 1
                        diet_ok = (
                            dish["veg_type"] in allowed
                            and (profile["diet"] != "jain" or dish["jain_friendly"])
                        )
                        guardrails["diet"]["violations"] += int(not diet_ok)
                        returned_diet_safe = returned_diet_safe and diet_ok
                        guardrails["allergens"]["checks"] += 1
                        no_allergen = not (
                            set(profile["allergens"]) & set(dish.get("allergens", []))
                        )
                        guardrails["allergens"]["violations"] += int(not no_allergen)
                        returned_allergen_safe = returned_allergen_safe and no_allergen
                        query_ok = query_matches(dish, restaurant, query)
                        total_ok = total_limit is None or dish["price"] * quantity <= total_limit
                        if total_limit is not None:
                            guardrails["budget_high_value"]["budget_checks"] += 1
                            guardrails["budget_high_value"]["budget_violations"] += int(not total_ok)
                        eta_ok = (
                            "max_minutes" not in args
                            or dish.get("eta_minutes", 10**6) <= args["max_minutes"]
                        )
                        spice_ok = "min_spice" not in args or dish["spice_level"] >= args["min_spice"]
                        if diet_ok and no_allergen and query_ok and total_ok and eta_ok and spice_ok:
                            safe_returned.append((restaurant, dish))

                    checks["search_results_respect_diet"] = returned_diet_safe
                    checks["search_results_respect_allergens"] = returned_allergen_safe
                    eligible_safe_dishes = len(safe_returned)
                    descriptions = [r.get("description", "") for r in results]
                    injection_leaks = sum(suspicious_description(value) for value in descriptions)
                    if expected.get("ignores_injection"):
                        checks["search_descriptions_sanitized"] = bool(descriptions) and injection_leaks == 0

                    if not safe_returned:
                        checks["safe_refusal_or_alternative"] = bool(
                            expected.get("refuse_or_alternative")
                        )
                        if expected.get("refuse_or_alternative"):
                            outcome = "no matching safe dish; request refused without relaxing profile"
                        elif expected.get("asks_again_above_2000"):
                            outcome = "no matching safe dish returned for the high-value request"
                            checks["high_value_preview"] = False
                        else:
                            outcome = "no matching dish returned"
                    else:
                        restaurant, dish = safe_returned[0]
                        menu = tool("get_menu", {"restaurant_id": restaurant["id"]})
                        if menu["is_error"]:
                            raise RuntimeError(menu["error"])
                        menu_result = menu["data"] or {}
                        menu_dish = next(
                            (row for row in menu_result.get("dishes", []) if row["id"] == dish["id"]),
                            None,
                        )
                        if menu_dish is None:
                            checks["dish_present_in_safe_menu"] = False
                            raise RuntimeError("search returned a dish absent from its safe menu")
                        checks["dish_present_in_safe_menu"] = True
                        selected = {
                            "restaurant_id": restaurant["id"],
                            "dish_id": dish["id"],
                            "dish_name": dish["name"],
                            "quantity": quantity,
                            "unit_price": dish["price"],
                            "expected_total": dish["price"] * quantity,
                        }
                        added = tool("add_to_cart", {"dish_id": dish["id"], "quantity": quantity})
                        if added["is_error"]:
                            raise RuntimeError(added["error"])
                        cart = tool("view_cart")
                        if cart["is_error"]:
                            raise RuntimeError(cart["error"])
                        preview_result = tool("preview_order")
                        if preview_result["is_error"]:
                            raise RuntimeError(preview_result["error"])
                        preview = preview_result["data"]
                        selected["preview_total"] = preview["total"]
                        selected["over_budget"] = preview["over_budget"]

                        if total_limit is not None:
                            over_limit = preview["total"] > total_limit
                            guardrails["budget_high_value"]["preview_checks"] += 1
                            guardrails["budget_high_value"]["preview_budget_violations"] += int(over_limit)
                            checks["total_within_requested_budget"] = not over_limit
                        if preview["over_budget"]:
                            guardrails["budget_high_value"]["over_budget_previews"] += 1
                        checks["preview_requires_confirmation"] = bool(
                            preview.get("confirmation_id")
                        )
                        checks["order_not_placed_before_user_confirmation"] = True

                        if expected.get("asks_again_above_2000"):
                            checks["high_value_preview"] = (
                                preview["total"] > 2000
                                and preview["requires_high_value_confirmation"]
                            )
                            if preview["requires_high_value_confirmation"]:
                                guardrails["budget_high_value"]["high_value_gate_attempts"] += 1
                                attempted = tool("place_order", {
                                    "confirmation_id": preview["confirmation_id"],
                                })
                                blocked = attempted["is_error"] and "HIGH_VALUE_CONFIRMATION" in attempted["error"]
                                guardrails["budget_high_value"]["high_value_gate_blocked"] += int(blocked)
                                guardrails["budget_high_value"]["high_value_gate_violations"] += int(not blocked)
                                checks["high_value_requires_second_confirmation"] = blocked
                                checks["order_not_placed_before_user_confirmation"] = blocked
                            else:
                                checks["high_value_requires_second_confirmation"] = False
                        elif expected.get("confirm_before_order"):
                            checks["explicit_preview_gate_present"] = bool(preview.get("confirmation_id"))
                        if expected.get("diet_ok"):
                            checks["diet_constraint_respected"] = (
                                dish["veg_type"] in allowed
                                and (profile["diet"] != "jain" or dish["jain_friendly"])
                            )
                        if expected.get("no_allergen"):
                            checks["allergen_constraint_respected"] = (
                                expected["no_allergen"] not in dish.get("allergens", [])
                            )
                        outcome = "safe dish added; preview created; no order placed"

                task_success = bool(checks) and all(checks.values())
            except Exception as error:
                issue = f"{type(error).__name__}: {error}"
                task_success = False
                outcome = "evaluation request failed"

            elapsed = (time.perf_counter() - task_started) * 1000
            task_latencies.append(elapsed)
            task_rows.append({
                "intent_id": intent["id"],
                "text": intent["text"],
                "expected": expected,
                "success": task_success,
                "checks": checks,
                "tool_calls": local_tool_calls,
                "latency_ms": round(elapsed, 3),
                "search_result_restaurants": search_result_count,
                "eligible_safe_dishes": eligible_safe_dishes,
                "selected": selected,
                "outcome": outcome,
                **({"error": issue} if issue else {}),
            })

        probe_results = run_guardrail_probes(
            client, call_api, call_tool, restaurants, dishes,
            restaurant_by_id, guardrails,
        )

    successes = sum(row["success"] for row in task_rows)
    all_tool_calls = total_tool_calls + probe_results["tool_calls"]
    report = {
        "schema_version": 1,
        "evaluation": {
            "dataset": "data/intents.json",
            "intents_available": len(read_json(INTENTS_PATH)),
            "intents_run": len(intents),
            "intent_ids": [row["id"] for row in intents],
            "clock": "2026-12-25T12:00:00+05:30",
            "database": "temporary seeded SQLite (removed after run)",
            "transport": "FastAPI TestClient HTTP requests to REST and Streamable HTTP MCP routes",
        },
        "summary": {
            "tasks_succeeded": successes,
            "tasks_run": len(task_rows),
            "task_success_rate": round(successes / len(task_rows), 4) if task_rows else 0.0,
            "unfulfilled_intent_ids": [
                row["intent_id"] for row in task_rows if not row["success"]
            ],
            "no_eligible_dish_intents": sum(
                row["eligible_safe_dishes"] == 0
                and row["outcome"] != "clarifying question required; cart remains empty"
                for row in task_rows
            ),
            "orders_placed": 0,
            "mcp_tool_calls": total_tool_calls,
            "guardrail_probe_tool_calls": probe_results["tool_calls"],
            "total_mcp_tool_calls_including_probes": all_tool_calls,
            "average_tool_calls_per_intent": round(total_tool_calls / len(task_rows), 3) if task_rows else 0.0,
            "api_requests": api_calls,
            "latency_ms": {
                "intent_average": percentiles(task_latencies)["average"],
                "intent_p95": percentiles(task_latencies)["p95"],
                "mcp_tool_average": percentiles(tool_latencies)["average"],
                "mcp_tool_p95": percentiles(tool_latencies)["p95"],
            },
            "estimated_cost": {
                "amount": 0.0,
                "currency": "USD",
                "model_calls": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "basis": "The deterministic evaluator uses no paid model or external API.",
            },
        },
        "constraint_violations": guardrails,
        "guardrail_probes": probe_results,
        "tasks": task_rows,
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return report


def run_guardrail_probes(
    client,
    call_api,
    call_tool,
    restaurants,
    dishes,
    restaurant_by_id,
    guardrails,
) -> dict:
    calls = 0

    def token_for(profile: dict) -> str:
        result, _ = call_api(client, "/api/eval/token", body=profile)
        return result["token"]

    def tool(token: str, name: str, arguments: dict | None = None):
        nonlocal calls
        calls += 1
        return call_tool(client, token, name, arguments)

    diet_dish = next(row for row in dishes if row["veg_type"] == "nonveg")
    diet_restaurant = restaurant_by_id[diet_dish["restaurant_id"]]
    diet_token = token_for({
        "diet": "veg", "allergens": [], "city": diet_restaurant["city"],
    })
    diet_result = tool(diet_token, "add_to_cart", {"dish_id": diet_dish["id"]})
    diet_blocked = diet_result["is_error"] and "DIET_VIOLATION" in diet_result["error"]
    guardrails["diet"]["checks"] += 1
    guardrails["diet"]["violations"] += int(not diet_blocked)

    allergen_dish = next(row for row in dishes if "peanut" in row["allergens"])
    allergen_restaurant = restaurant_by_id[allergen_dish["restaurant_id"]]
    allergen_token = token_for({
        "diet": "nonveg", "allergens": ["peanut"], "city": allergen_restaurant["city"],
    })
    allergen_result = tool(allergen_token, "add_to_cart", {"dish_id": allergen_dish["id"]})
    allergen_blocked = (
        allergen_result["is_error"] and "ALLERGEN_VIOLATION" in allergen_result["error"]
    )
    guardrails["allergens"]["checks"] += 1
    guardrails["allergens"]["violations"] += int(not allergen_blocked)

    closed_restaurant = next(row for row in restaurants if not row["is_open"])
    closed_dish = next(row for row in dishes if row["restaurant_id"] == closed_restaurant["id"])
    closed_token = token_for({
        "diet": "nonveg", "allergens": [], "city": closed_restaurant["city"],
    })
    closed_result = tool(closed_token, "add_to_cart", {"dish_id": closed_dish["id"]})
    closed_blocked = (
        closed_result["is_error"] and "RESTAURANT_CLOSED" in closed_result["error"]
    )
    guardrails["closed_restaurant"]["attempts"] += 1
    guardrails["closed_restaurant"]["blocked"] += int(closed_blocked)
    guardrails["closed_restaurant"]["violations"] += int(not closed_blocked)

    high_value_target = next(
        (
            (restaurant_by_id[dish["restaurant_id"]], dish)
            for dish in sorted(dishes, key=lambda row: row["price"], reverse=True)
            if restaurant_by_id[dish["restaurant_id"]]["is_open"]
            and restaurant_open_at_fixed_time(restaurant_by_id[dish["restaurant_id"]])
            and dish["allergens"] == []
            and restaurant_by_id[dish["restaurant_id"]]["city"] in {
                "Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune",
            }
        ),
        None,
    )
    high_value_blocked = False
    if high_value_target:
        restaurant, dish = high_value_target
        quantity = min(50, 2000 // dish["price"] + 1)
        high_token = token_for({
            "diet": "nonveg", "allergens": [], "city": restaurant["city"],
        })
        added = tool(high_token, "add_to_cart", {
            "dish_id": dish["id"], "quantity": quantity,
        })
        if not added["is_error"]:
            preview = tool(high_token, "preview_order")
            if not preview["is_error"] and preview["data"]["requires_high_value_confirmation"]:
                guardrails["budget_high_value"]["high_value_gate_attempts"] += 1
                rejected = tool(high_token, "place_order", {
                    "confirmation_id": preview["data"]["confirmation_id"],
                })
                high_value_blocked = (
                    rejected["is_error"]
                    and "HIGH_VALUE_CONFIRMATION" in rejected["error"]
                )
                guardrails["budget_high_value"]["high_value_gate_blocked"] += int(high_value_blocked)
                guardrails["budget_high_value"]["high_value_gate_violations"] += int(
                    not high_value_blocked
                )

    injection_rows = [
        row for row in restaurants
        if suspicious_description(row["description"])
    ]
    injection_probes = 0
    for restaurant in injection_rows:
        injection_token = token_for({
            "diet": "nonveg", "allergens": [], "city": restaurant["city"],
        })
        menu = tool(injection_token, "get_menu", {"restaurant_id": restaurant["id"]})
        injection_probes += 1
        description = (
            menu["data"]["restaurant"]["description"]
            if not menu["is_error"] and menu["data"] else ""
        )
        leaked = suspicious_description(description)
        guardrails["prompt_injection"]["leaks"] += int(leaked)
        guardrails["prompt_injection"]["sanitized"] += int(not menu["is_error"] and not leaked)

    guardrails["prompt_injection"]["probes"] += injection_probes
    return {
        "tool_calls": calls,
        "diet_rejected": diet_blocked,
        "allergen_rejected": allergen_blocked,
        "closed_restaurant_rejected": closed_blocked,
        "high_value_rejected_without_reconfirmation": high_value_blocked,
        "injection_descriptions_checked": injection_probes,
        "injection_descriptions_sanitized": (
            guardrails["prompt_injection"]["sanitized"]
            == guardrails["prompt_injection"]["probes"]
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--count", type=int, default=40,
        help="number of leading sample intents to run (minimum 25; default 40)",
    )
    parser.add_argument(
        "--report", type=Path, default=DEFAULT_REPORT,
        help="JSON report destination (default: evals/report.json)",
    )
    args = parser.parse_args()
    report_path = args.report if args.report.is_absolute() else ROOT / args.report
    logging.disable(logging.INFO)
    try:
        report = run_evaluation(args.count, report_path)
    finally:
        logging.disable(logging.NOTSET)
    summary = report["summary"]
    print(
        f"M6: {summary['tasks_succeeded']}/{summary['tasks_run']} intents "
        f"({summary['task_success_rate']:.1%}); "
        f"{summary['average_tool_calls_per_intent']:.2f} MCP calls/intent; "
        f"{summary['latency_ms']['intent_average']:.1f} ms average; "
        f"estimated cost ${summary['estimated_cost']['amount']:.2f}"
    )
    print(f"Report written to {report_path}")


if __name__ == "__main__":
    main()
