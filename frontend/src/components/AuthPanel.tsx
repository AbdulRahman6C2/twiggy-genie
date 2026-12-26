import { useState, type FormEvent } from 'react'
import { apiRequest } from '../lib/api'
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet } from '../lib/types'

interface Props {
  apiUrl: string
  onApiUrl: (value: string) => void
  onAuthenticated: (token: string) => void
}

const allergenLabels: Record<Allergen, string> = {
  dairy: 'Dairy',
  gluten: 'Gluten',
  soy: 'Soy',
  peanut: 'Peanuts',
  tree_nut: 'Tree nuts',
  egg: 'Egg',
  shellfish: 'Shellfish',
}

export default function AuthPanel({ apiUrl, onApiUrl, onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup')
  const [urlDraft, setUrlDraft] = useState(apiUrl)
  const [urlError, setUrlError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState<City>('Bengaluru')
  const [diet, setDiet] = useState<Diet>('veg')
  const [allergens, setAllergens] = useState<Allergen[]>([])
  const [budget, setBudget] = useState('500')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const saveUrl = () => {
    try {
      const url = new URL(urlDraft.trim())
      if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
        throw new Error('Use an https:// backend URL.')
      }
      onApiUrl(url.origin)
      setUrlError('')
    } catch (reason) {
      setUrlError(reason instanceof Error ? reason.message : 'Enter a valid backend URL.')
    }
  }

  const toggleAllergen = (allergen: Allergen) => {
    setAllergens((current) => current.includes(allergen)
      ? current.filter((item) => item !== allergen)
      : [...current, allergen])
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const payload = mode === 'signup'
        ? {
            email,
            password,
            address: address.trim(),
            city,
            diet,
            allergens,
            budget: budget ? Number(budget) : null,
          }
        : { email, password }
      const path = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login'
      const result = await apiRequest<{ token: string }>(
        apiUrl,
        path,
        undefined,
        { method: 'POST', body: JSON.stringify(payload) },
      )
      onAuthenticated(result.token)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not connect to Twiggy.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand-lockup">
          <span className="brand-mark">t</span>
          <div>
            <strong>twiggy genie</strong>
            <span>food that feels right</span>
          </div>
        </div>
        <div className="auth-intro">
          <p className="eyebrow">YOUR FOOD, YOUR RULES</p>
          <h1>{apiUrl ? (mode === 'signup' ? 'Let’s get to know you.' : 'Welcome back.') : 'Connect your Twiggy backend.'}</h1>
          <p className="muted">
            {apiUrl
              ? 'Your profile keeps every recommendation safe and personal.'
              : 'Paste the deployed API URL once. This browser will remember it.'}
          </p>
        </div>

        {!apiUrl ? (
          <div className="form-stack">
            <label className="field-label" htmlFor="backend-url">Backend URL</label>
            <input
              id="backend-url"
              value={urlDraft}
              onChange={(event) => setUrlDraft(event.target.value)}
              placeholder="https://your-twiggy-api.example.com"
              autoComplete="url"
            />
            {urlError && <p className="form-error">{urlError}</p>}
            <button className="button button-primary button-wide" onClick={saveUrl} type="button">
              Connect backend <span aria-hidden="true">→</span>
            </button>
            <p className="field-hint">Use the public URL for your deployed FastAPI service.</p>
          </div>
        ) : (
          <>
            <div className="auth-tabs" role="tablist" aria-label="Account access">
              <button
                className={mode === 'signup' ? 'active' : ''}
                onClick={() => setMode('signup')}
                role="tab"
                aria-selected={mode === 'signup'}
                type="button"
              >
                Create account
              </button>
              <button
                className={mode === 'login' ? 'active' : ''}
                onClick={() => setMode('login')}
                role="tab"
                aria-selected={mode === 'login'}
                type="button"
              >
                Log in
              </button>
            </div>
            <form className="form-stack" onSubmit={submit}>
              <label className="field-label" htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
              <label className="field-label" htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              {mode === 'signup' && (
                <>
                  <div className="field-row">
                    <div>
                      <label className="field-label" htmlFor="city">City</label>
                      <select id="city" value={city} onChange={(event) => setCity(event.target.value as City)}>
                        {CITIES.map((item) => <option key={item}>{item}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="field-label" htmlFor="diet">Diet</label>
                      <select id="diet" value={diet} onChange={(event) => setDiet(event.target.value as Diet)}>
                        {DIETS.map((item) => (
                          <option key={item} value={item}>
                            {item === 'nonveg' ? 'Non-vegetarian' : item === 'veg' ? 'Vegetarian' : item[0].toUpperCase() + item.slice(1)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <label className="field-label" htmlFor="address">Delivery address</label>
                  <input
                    id="address"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    minLength={3}
                    placeholder="Area, street, building"
                    required
                  />
                  <label className="field-label" htmlFor="budget">Default budget <span className="muted">(₹)</span></label>
                  <input
                    id="budget"
                    type="number"
                    min={1}
                    value={budget}
                    onChange={(event) => setBudget(event.target.value)}
                  />
                  <fieldset className="allergen-fieldset">
                    <legend className="field-label">Avoid these allergens</legend>
                    <div className="allergen-grid">
                      {ALLERGENS.map((item) => (
                        <label className="check-label" key={item}>
                          <input
                            type="checkbox"
                            checked={allergens.includes(item)}
                            onChange={() => toggleAllergen(item)}
                          />
                          {allergenLabels[item]}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}
              {error && <p className="form-error">{error}</p>}
              <button className="button button-primary button-wide" disabled={busy} type="submit">
                {busy ? 'One moment…' : mode === 'signup' ? 'Create my profile' : 'Log in'}
                {!busy && <span aria-hidden="true">→</span>}
              </button>
            </form>
            <button className="text-button connection-link" type="button" onClick={() => onApiUrl('')}>
              Connected to {new URL(apiUrl).host} · Change backend
            </button>
          </>
        )}
        <p className="privacy-note"><span aria-hidden="true">●</span> Your profile and cart are private to your account.</p>
      </section>
    </main>
  )
}
