// all food safety rules are plain code here. the LLM cannot change them.
const RANK = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
export const stricter = (a, b) => (b && RANK[b] > (RANK[a] ?? -1) ? b : a);

const SYNONYMS = { groundnut: 'peanut', milk: 'dairy', lactose: 'dairy', wheat: 'gluten', soya: 'soy', nuts: 'nut', treenut: 'tree nut' };
export function allergen(word) {
  let w = String(word).toLowerCase().trim().replace(/[_-]/g, ' ');
  if (SYNONYMS[w]) return SYNONYMS[w];
  w = w.replace(/s$/, '');
  return SYNONYMS[w] || w;
}
function expand(list = []) {
  const out = new Set(list.map(allergen));
  if (out.has('nut')) { out.add('peanut'); out.add('tree nut'); }
  return out;
}

// returns null if safe, else the reason
export function whyUnsafe(dish, rules) {
  const bad = expand(rules.allergens);
  const hit = expand(dish.allergens);
  for (const a of hit) if (bad.has(a)) return `contains ${a}`;
  if (rules.diet === 'jain' && !(dish.jain && dish.diet === 'veg')) return 'not Jain-friendly';
  if (rules.diet === 'veg' && dish.diet !== 'veg') return 'not vegetarian';
  if (rules.diet === 'eggetarian' && dish.diet === 'nonveg') return 'non-veg';
  return null;
}
export const mergeRules = (profile, extra = {}) => ({
  diet: stricter(profile.diet, extra.diet),
  allergens: [...new Set([...(profile.allergens || []), ...(extra.allergens || [])])],
});

// read limits from what the USER typed (not from what the model says)
const KNOWN = ['peanuts?', 'groundnuts?', 'tree ?nuts?', 'nuts?', 'dairy', 'milk', 'lactose', 'gluten', 'wheat', 'eggs?', 'soya?', 'shellfish', 'fish', 'sesame', 'mustard'];
export function rulesFromText(text) {
  const t = text.toLowerCase().replace(/(\d),(?=\d)/g, '$1');
  const out = { allergens: [] };
  for (const k of KNOWN) {
    const re = new RegExp(`\\b(no|without|allergic to|allergy to)\\s+(\\w+\\s*(,|and|or)\\s*)*${k}\\b|\\b${k}\\s+allergy`);
    if (re.test(t)) out.allergens.push(allergen(k.replace(/\?/g, '').replace(' ', ' ')));
  }
  const money = t.match(/(?:under|below|within|less than|max|budget(?: is| of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|km|hour))/);
  if (money) out.budget = Number(money[1]);
  const diet = t.match(/\b(?:i'?m|i am)\s+(?:a\s+)?(jain|vegetarian|veg|eggetarian)\b/);
  if (diet) out.diet = diet[1] === 'vegetarian' ? 'veg' : diet[1];
  return out;
}
export const isYes = (s) => /^\s*(yes|y|yes please|confirm|haan|yes,? (place|confirm)( it| the order| order)?|place (the )?order)\s*[.!]*\s*$/i.test(s);
