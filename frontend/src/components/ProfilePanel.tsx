import { useState, type FormEvent } from 'react'
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet, type Profile } from '../lib/types'

const allergenLabels: Record<Allergen, string> = {
  dairy: 'Dairy',
  gluten: 'Gluten',
  soy: 'Soy',
  peanut: 'Peanuts',
  tree_nut: 'Tree nuts',
  egg: 'Egg',
  shellfish: 'Shellfish',
}

interface Props {
  profile: Profile
  saving: boolean
  onSave: (profile: Profile) => Promise<void>
}

export default function ProfilePanel({ profile, saving, onSave }: Props) {
  const [draft, setDraft] = useState(profile)
  const [error, setError] = useState('')

  const toggleAllergen = (allergen: Allergen) => {
    setDraft((current) => ({
      ...current,
      allergens: current.allergens.includes(allergen)
        ? current.allergens.filter((item) => item !== allergen)
        : [...current.allergens, allergen],
    }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await onSave({ ...draft, budget: draft.budget ? Number(draft.budget) : null })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Profile could not be saved.')
    }
  }

  return (
    <details className="profile-card" open>
      <summary>
        <span className="panel-icon">✳</span>
        <span>
          <strong>Your profile</strong>
          <small>{profile.city} · {profile.diet === 'nonveg' ? 'Non-veg' : profile.diet}</small>
        </span>
        <span className="summary-chevron" aria-hidden="true">⌄</span>
      </summary>
      <form className="profile-form" onSubmit={submit}>
        <label className="field-label" htmlFor="profile-city">City</label>
        <select
          id="profile-city"
          value={draft.city}
          onChange={(event) => setDraft({ ...draft, city: event.target.value as City })}
        >
          {CITIES.map((city) => <option key={city}>{city}</option>)}
        </select>
        <label className="field-label" htmlFor="profile-diet">Diet</label>
        <select
          id="profile-diet"
          value={draft.diet}
          onChange={(event) => setDraft({ ...draft, diet: event.target.value as Diet })}
        >
          {DIETS.map((diet) => (
            <option key={diet} value={diet}>
              {diet === 'nonveg' ? 'Non-vegetarian' : diet === 'veg' ? 'Vegetarian' : diet[0].toUpperCase() + diet.slice(1)}
            </option>
          ))}
        </select>
        <label className="field-label" htmlFor="profile-address">Delivery address</label>
        <input
          id="profile-address"
          value={draft.address}
          minLength={3}
          required
          onChange={(event) => setDraft({ ...draft, address: event.target.value })}
        />
        <label className="field-label" htmlFor="profile-budget">Default budget <span className="muted">(₹)</span></label>
        <input
          id="profile-budget"
          type="number"
          min={1}
          value={draft.budget ?? ''}
          onChange={(event) => setDraft({ ...draft, budget: event.target.value ? Number(event.target.value) : null })}
        />
        <fieldset className="allergen-fieldset">
          <legend className="field-label">Allergens to avoid</legend>
          <div className="allergen-grid compact">
            {ALLERGENS.map((allergen) => (
              <label className="check-label" key={allergen}>
                <input
                  type="checkbox"
                  checked={draft.allergens.includes(allergen)}
                  onChange={() => toggleAllergen(allergen)}
                />
                {allergenLabels[allergen]}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="form-error">{error}</p>}
        <button className="button button-dark button-wide" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </form>
    </details>
  )
}
