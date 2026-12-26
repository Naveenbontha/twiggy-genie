import type { Profile } from "@/lib/client";

const DIETS = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["jain", "Jain"], ["nonveg", "Non-vegetarian"]] as const;
const ALLERGENS = [["peanut", "Peanuts"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["egg", "Egg"], ["soy", "Soy"], ["fish", "Fish"], ["shellfish", "Shellfish"], ["sesame", "Sesame"], ["mustard", "Mustard"]] as const;

/** Reads the shared fields back out of a submitted form. */
export function readProfile(form: FormData) {
  const other = String(form.get("other_allergens") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    name: String(form.get("name")), address: String(form.get("address")), city: String(form.get("city")), diet: String(form.get("diet")),
    budget: Number(form.get("budget")), allergens: [...form.getAll("allergens").map(String), ...other],
  };
}

export function ProfileFields({ cities, value }: { cities: string[]; value?: Profile }) {
  const known = new Set<string>(ALLERGENS.map(([id]) => id));
  return (
    <>
      <label className="grid gap-1 text-sm font-medium">Name<input name="name" className="field" defaultValue={value?.name} autoComplete="name" required /></label>
      <label className="grid gap-1 text-sm font-medium">Delivery address<input name="address" className="field" defaultValue={value?.address} autoComplete="street-address" required minLength={3} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm font-medium">City<select name="city" className="field" defaultValue={value?.city} required>{cities.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Usual budget (₹)<input name="budget" type="number" inputMode="numeric" min={50} max={100000} className="field" defaultValue={value?.budget ?? 500} required /></label>
      </div>
      <fieldset className="grid gap-2"><legend className="mb-1 text-sm font-medium">Diet</legend>
        <div className="flex flex-wrap gap-2">{DIETS.map(([id, label]) => <Chip key={id} type="radio" name="diet" value={id} label={label} checked={(value?.diet ?? "veg") === id} />)}</div>
      </fieldset>
      <fieldset className="grid gap-2"><legend className="mb-1 text-sm font-medium">Allergens to block</legend>
        <div className="flex flex-wrap gap-2">{ALLERGENS.map(([id, label]) => <Chip key={id} type="checkbox" name="allergens" value={id} label={label} checked={value?.allergens.includes(id)} />)}</div>
        <input name="other_allergens" aria-label="Other allergens" className="field" placeholder="Others, separated by commas" defaultValue={value?.allergens.filter((a) => !known.has(a)).join(", ")} />
      </fieldset>
    </>
  );
}

function Chip({ label, checked, ...input }: { label: string; checked?: boolean; type: string; name: string; value: string }) {
  return (
    <label className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-sm has-checked:border-leaf has-checked:bg-tint has-checked:font-medium has-focus-visible:outline-2 has-focus-visible:outline-leaf">
      <input {...input} defaultChecked={checked} className="sr-only" />{label}
    </label>
  );
}
