// Reads, never changes, Kevin's ReciPal recipes through his ReciPal helper, so Kitchen > Supplies can
// tell which SOS ingredients the flavors he makes actually use. GET requests only. The helper's address
// is kept private in Vercel as RECIPAL_HELPER_URL (Shop Book's code is public); the ReciPal key stays in
// the helper and never passes through Shop Book.
export const config = { maxDuration: 30 };

const MAX_RECIPES = 40, MAX_DEPTH = 3, AT_ONCE = 8;

async function getJson(base, path) {
  const reply = await fetch(base + path, { method: "GET", headers: { Accept: "application/json" } });
  if (!reply.ok) throw new Error("ReciPal answered " + reply.status);
  return reply.json();
}
const ingredientsOf = (d) => {
  const list = (d && d.recipe && d.recipe.recipe_ingredients) || (d && d.recipe_ingredients) || (Array.isArray(d) ? d : []);
  return list.map((x) => (x && x.recipe_ingredient) || x).filter(Boolean);
};
async function inBatches(items, work) {
  const out = [];
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(work))));
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Read only." });
  const base = (process.env.RECIPAL_HELPER_URL || "").trim().replace(/\/+$/, "");
  if (!base) return res.status(200).json({ success: false, notSetUp: true });
  const ids = [...new Set(String((req.query && req.query.ids) || "").split(",").map((s) => s.trim()).filter((s) => /^\d{1,9}$/.test(s)))].slice(0, MAX_RECIPES);
  if (!ids.length) return res.status(200).json({ success: false, error: "No recipes asked for." });

  const names = new Set(), subNames = new Set(), seenRecipe = new Set(), detail = new Map(), read = [], failed = [];
  let subCount = 0;
  async function readRecipe(id, depth, top) {
    if (seenRecipe.has(id) || depth > MAX_DEPTH) return;
    seenRecipe.add(id);
    let list;
    try { list = ingredientsOf(await getJson(base, `/v1/recipes/${id}/recipe_ingredients`)); }
    catch (e) { if (top) failed.push(id); return; }
    if (top) read.push({ id, count: list.length }); else subCount++;
    // An ingredient made from another recipe (a cracker base, a topping) is a sub-recipe: read its ingredients too.
    const ingIds = [...new Set(list.map((x) => x.ingredient_id).filter((v) => /^\d{1,9}$/.test(String(v))).map(String))].filter((i) => !detail.has(i));
    await inBatches(ingIds, async (i) => {
      try { const d = await getJson(base, `/v1/ingredients/${i}`); detail.set(i, (d && d.ingredient) || d || {}); }
      catch (e) { detail.set(i, {}); }
    });
    // A bought ingredient's name is kept for matching to SOS. A sub-recipe's own name is not (it isn't
    // bought); its ingredients are read instead, all the way down.
    const subs = [];
    list.forEach((x) => {
      const g = detail.get(String(x.ingredient_id)) || {};
      if (g.subrecipe && /^\d{1,9}$/.test(String(g.recipe_id))) { subs.push(String(g.recipe_id)); if (x.name) subNames.add(String(x.name)); }
      else if (x.name) names.add(String(x.name));
    });
    for (const s of subs) await readRecipe(s, depth + 1, false);
  }
  try {
    await inBatches(ids, (id) => readRecipe(id, 0, true));
  } catch (e) {
    return res.status(200).json({ success: false, error: "ReciPal couldn't be read just now." });
  }
  if (!read.length) return res.status(200).json({ success: false, error: "ReciPal couldn't be read just now.", failed });
  return res.status(200).json({ success: true, recipesRead: read.length, failed, subRecipes: subCount, subRecipeNames: [...subNames], names: [...names] });
}
