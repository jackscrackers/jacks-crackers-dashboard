// Kitchen supplies: Kevin's SOS ingredients and supplies, with his "Running low" and "Hide" marks.
// The list is read, never changed, by the Shop Book planner helper ("supplies"), from the
// "SOS On-Hand Sync" tab, so new SOS items show up on their own. Marks are saved by the helper
// ("supplyMark") in a "Kitchen Supplies" tab of the same sheet, so every device sees them.
// Until the helper has those two answers, a practice copy shows the list as it was in SOS on the
// morning of Dec 15, 2026, and the app keeps marks on the device only. The live app never uses it.
const SNAPSHOT_TAKEN = "2026-12-15T09:13:14Z";
const I = "Z-Ingredients", S = "ZZ-Supplies", N = "";
const SNAPSHOT = [
[199,"Alcoholic beverage, distilled, vodka, 80 proof",I,0],[114,"Alcoholic Beverage, wine, table, red, Cabernet Sauvignon",I,-10788.75],
[154,"Alcoholic beverage, wine, table, white",I,-6235.86631],[169,"Alcoholic beverage, wine, table, white, Chardonnay",I,0],
[152,"Alcoholic beverage, wine, table, white, Pinot Gris (Grigio)",I,-17207.6],[160,"Animal fat, bacon grease",I,-1591.77906],
[147,"Apple Cider Vinegar",I,-1.5],[120,"Apple Cider, Kauffman's",I,-4301.00013],[143,"Apples, raw, with skin",I,0],
[162,"Bacon extract",I,-777.3289],[210,"Bacon extract 2",I,0],[126,"Basil, fresh",I,-11],[145,"BelGioioso Asiago Cheese",I,2],
[176,"Blood Orange  Olive Oil",I,-13.5],[149,"Bob's Red Mill Gluten Free Flour Blend",I,0],[142,"Butter Olive Oil",I,-1564.72964],
[115,"Chili  Olive Oil",I,0],[118,"Chocolate, dark, 70-85% cacao solids",I,0],[117,"Cinnamon Stick",I,0],[175,"Clementine Flavoring",I,-6],
[121,"Cocoa, dry powder, unsweetened",I,-73.33333],[241,"Cocoa, dry powder, unsweetened (2)",I,0],[195,"Coffee Extract Nielsen-Massey",I,0],
[194,"Coffee, brewed from grounds, prepared with tap water",I,0],[197,"Coffee, instant, regular, powder",I,0],[144,"Cranberries, dried, sweetened",I,-140],
[193,"Cream, fluid, heavy whipping",I,0],[157,"Dark Chocolate Olive Oil",I,0],[227,"Dill Oil Extract",I,-5.9],[170,"Dried lemon peel - KTM Enjoy",I,0],
[163,"Fiori di Sicilla Extract",I,-163.44],[156,"Flour, Graham",I,-1066.00001],[233,"Freeze Dried Peaches",I,0],[186,"Freeze dried spinach",I,-4.6],
[231,"Freeze Dried Strawberry Powder",I,0],[165,"Garlic Olive Oil",I,-1291.96373],[192,"Green Chilli Olive Oil",I,-161.5],
[134,"Herb de Provance  Olive Oil",I,-3443.2125],[146,"Honey",I,-33.5],[167,"Italian Seasoning",I,-459.80058],
[151,"King Arthur Flour Unbleached AP Flour",I,443.92973],[182,"King Arthur Pastry Flour",I,-3499981.676],[171,"Lavender, dried",I,-203.61699],
[181,"Leavening agents, yeast, baker's, active dry",I,0],[217,"Lemon Extract",I,-90.5],[225,"Lemon juice, raw",I,-215.5],[223,"Lemon Oil - Gold Coast",I,-48.5],
[220,"Lemon Olive Oil",I,0],[137,"Lemon peel, raw",I,0],[178,"Lime juice, raw",I,-6],[214,"Limoncello Liqueur",I,-14800],[168,"Liquid Smoke",I,-2453.52],
[161,"Milk, buttermilk, fluid, whole",I,-8726.7922],[201,"Milk, canned, condensed, sweetened",I,-15],[213,"Natural Apple Flavor",I,0],
[141,"Nuts, coconut meat, dried (desiccated), sweetened, shredded",I,0],[127,"Nuts, coconut milk, canned (liquid expressed from grated meat and water)",I,0],
[215,"Nuts, pistachio nuts, dry roasted, with salt added",I,0],[179,"Organic Lavender Extract",I,-38.97999],[158,"Papa's Angry Sauce",I,-502],
[221,"Peach Extract, Organic",I,-9],[177,"Persian Lime Olive Oil",I,-13.5],[218,"Pistachio Extract",I,-28],[148,"Pumpkin extract",I,0],[123,"Pumpkin Puree",I,-1],
[140,"Pure Olive Oil",I,0],[135,"Red Star Aluminum Free Baking Powder",I,4474.58641],[191,"Roasted Garlic Powder",I,-3184.73071],[150,"Rose Water",I,0],
[369,"Rosemary",I,15.2],[380,"Rum",I,-2183.07547],[245,"Sage Olive Oil",I,-76.2],[122,"Salt, table",I,915.49961],[129,"Seeds, sesame seeds, whole, dried",I,-28.1],
[536,"Spices, basil, dried",I,0],[216,"Spices, cardamom",I,0],[224,"Spices, dill weed, dried",I,-24.5],[164,"Spices, garlic powder",I,2.8],
[128,"Spices, nutmeg, ground",I,-49.33833],[116,"Spices, pepper, black",I,-113.32223],[172,"Spices, pepper, red or cayenne",I,-38],[138,"Strawberries, raw",I,0],
[219,"Sugar, granulated",I,634.39899],[501,"Sugar, Powdered",I,-81746.00522],[412,"Sundried Tomatoes",I,2],[184,"Sundried Tomatoes Julienne Sliced in Oil with Herbs",I,2],
[124,"Syrups, maple",I,-803.6],[173,"tequila",I,-84],[417,"Tomato Paste",I,-3],[416,"Tomatoes, Canned",I,-3],[139,"Tomatoes, Sun-Dried",I,4],[174,"Triple Sec",I,-36],
[189,"Tuscan Herb  Olive Oil",I,-2664.41277],[133,"Vanilla Bean",I,0],[125,"Vanilla extract",I,-12.80702],[212,"Vinegar, apple cider, organic, raw unfiltered",I,-36],
[187,"Vinegar, balsamic",I,0],[185,"Wheat flour, white, all-purpose, enriched, unbleached",I,-305998.6403],[198,"Whole Coffee Beans, Roasted",I,0],[203,"Whole Milk",I,0],
[188,"Wild Mushroom & Sage Olive Oil",I,98.6],[119,"Yellow Corn Meal",I,0],
[413,"15oz Bulk Bag",S,200],[250,"4 case shipping Box",S,0],[249,"8-Case Shipping Box",S,50],[264,"Bacon- Flavor Label",S,262],[265,"Bacon- Nutrition Label",S,262],
[414,"Buttermilk Bacon Flavor Label",S,999],[415,"Buttermilk Bacon Nutrition Label",S,1164],[248,"Case Boxes",S,129],[515,"Chocolate Graham Flavor Label",S,50],
[516,"Chocolate Graham NutritionLabel",S,50],[286,"Clementine Flavor Label",S,-98],[287,"Clementine- Nutrition Label",S,-98],[310,"Coffee Flavor Label",S,81],
[311,"Coffee Nutrition Label",S,141],[274,"Cranberry- Flavor Label",S,-215],[275,"Cranberry- Nutrition Label",S,-129],[276,"Dill- Flavor Label",S,885],
[277,"Dill- Nutrition Label",S,0],[284,"Egg Nog- Flavor Label",S,220],[285,"Egg Nog- Nutrition Label",S,280],[268,"Fire- Flavor Label",S,250],[269,"Fire- Nutrition Label",S,287],
[315,"Garlic Flavor Label",S,943],[263,"Garlic Nutrition Label",S,834],[292,"Garlic Snack- Flavor Label",S,0],[293,"Garlic Snack- Nutrition Label",S,1000],
[153,"Generic Packaging 1",S,0],[514,"Graham Cracker Nutrition Label",S,750],[394,"Graham Flavor Label",S,388],[393,"Graham Nutrition Label",S,285],
[243,"Inner Bags",S,-238],[255,"Jack's Tissue Paper",S,0],[266,"Lavender- Flavor Label",S,88],[267,"Lavender- Nutrition Label",S,16],
[513,"Lavender Rosemary Nutrition Label",S,1536],[288,"Lemon- Flavor Label",S,325],[289,"Lemon- Nutrition Label",S,-67],[247,"Logo Sticker",S,426],
[270,"Maple- Flavor Label",S,-20],[271,"Maple- Nutrition Label",S,-20],[283,"Mulled Win- Nutrition Label",S,172],[282,"Mulled Wine- Flavor Label",S,112],
[253,"Multi Bag Shipping Box",S,0],[278,"Peach- Flavor Label",S,246],[279,"Peach- Nutrition Label",S,274],[280,"Pumpkin- Flavor Label",S,-511],[281,"Pumpkin- Nutrition Label",S,-341],
[297,"Red Bulk- Flavor Label",S,0],[298,"Red Bulk- Nutrition Label",S,-290],[256,"Red- Flavor Label",S,706],[257,"Red- Nutrition Label",S,158],[294,"Red Snack- Flavor Label",S,0],
[295,"Red Snack- Nutrition Label",S,0],[307,"Red Wine Flavor Label",S,824],[308,"Red Wine Nutrition Label",S,1360],[254,"Sampler Box",S,75],[251,"Single Bag Shipping Box",S,0],
[518,"Spicy Chocolate Graham Flavor Label",S,0],[517,"Spicy Chocolate Graham Nutrition Label",S,0],[309,"Spinach Flavor Label",S,219],[273,"Spinach- Nutrition Label",S,608],
[290,"Strawberry- Flavor Label",S,-7],[291,"Strawberry- Nutrition Label",S,198],[260,"Tomato- Flavor Label",S,570],[261,"Tomato- Nutrition Label",S,578],
[252,"Two-Case Shipping Box",S,0],[299,"While Bulk- Flavor Label",S,0],[300,"White Bulk- Nutrition Label",S,346],[258,"White- Flavor Label",S,-5],[246,"White Outer Bags",S,-40],
[296,"White Snack- Flavor Label",S,301],[301,"White Snack- Nutrition Label",S,0],[259,"White Wine- Nutrition Label",S,540],[352,"White Wine Pouch",S,0],
[330,"18x18x12",N,20],[406,"45oz Bulk Bags Clear",N,500],[317,"Allspice",N,-0.5],[336,"apple extract",N,-26],[392,"Beer",N,-324],[411,"Blueberry Goop",N,-21],
[487,"Boiled Cider",N,-6],[491,"Butter",N,-275238.7881],[350,"Buttermilk Bacon Pouch",N,0],[528,"Chick'n Topping",N,0],[316,"Cinnamon",N,-3.83333],[527,"Citric Acid",N,0],
[509,"Cocca Powder",N,-48],[479,"Cracked Pepper & Sage Flavor Label",N,496],[480,"Cracked Pepper and Sage Nutrition Label",N,600],[353,"Garlic Herb Pouch",N,0],
[377,"Ginger, Ground",N,0],[378,"Ginger, Ground (2)",N,-55.66666],[321,"Hardware",N,1],[512,"Lavender Rosemary Flavor Label",N,1536],[477,"lemon",N,-2.25],
[390,"Malt Syrup",N,-41],[486,"maple syrup",N,-6],[318,"Masa",N,1],[379,"Molassas",N,-540.175],[382,"Oat Bran",N,-1.5],[505,"Peppermint Extract",N,-20],
[335,"Pistachio Powder",N,-182],[499,"Ranch Flavoring",N,-14],[347,"Red Wine Pouch",N,0],[338,"Roasted Peach Flavor Label",N,-51],[339,"Roasted Peach Nutrition Label",N,-51],
[483,"Rosemary, Dried",N,-5.09999],[478,"Sage, Rubbed",N,-216],[332,"Sample Bags",N,1000],[363,"Smoked Olive Oil",N,-180.64317],[391,"Spent Grain",N,-152.5],
[506,"Spicy Chocolate Mint Flavor Label",N,-165],[507,"Spicy Chocolate Mint Nutrition Label",N,-165],[349,"Tomato Basil Pouch",N,0],[381,"Wheat Germ",N,-13.8],
[328,"White Wine Flavor Label",N,290],[329,"White Wine Nutrition Label",N,1034],[348,"White Wine Pouch",N,0],[331,"ZZ- Shipping Labels",N,500]
].map(([id, name, category, onHand]) => ({ id: String(id), name, sku: "", category, type: "Inventory Item", onHand }));

async function askHelper(helper, params) {
  const reply = await fetch(`${helper}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const raw = await new Promise((resolve, reject) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => resolve(b)); req.on("error", reject); });
  try { return JSON.parse(raw || "{}"); } catch (e) { return {}; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  const practice = process.env.VERCEL_ENV !== "production";
  if (req.method === "POST") {
    const b = await readBody(req);
    const id = String(b.id || "");
    if (!/^\d{1,9}$/.test(id)) return res.status(200).json({ success: false, error: "That item couldn't be found." });
    if (!helper) return res.status(200).json({ success: false, shared: false });
    try {
      const out = await askHelper(helper, { want: "supplyMark", id, low: b.low ? "1" : "0", hidden: b.hidden ? "1" : "0", keep: b.keep ? "1" : "0", urgent: b.urgent ? "1" : "0" });
      if (out && out.success) return res.status(200).json({ success: true, shared: true });
      return res.status(200).json({ success: false, shared: false, error: (out && out.error) || "The mark wasn't saved." });
    } catch (e) {
      return res.status(200).json({ success: false, shared: false, error: "The mark wasn't saved. Try again in a minute." });
    }
  }
  let answer = null;
  if (helper) {
    try { answer = await askHelper(helper, { want: "supplies" }); } catch (e) { answer = null; }
  }
  if (answer && answer.success && Array.isArray(answer.items)) {
    // urgentReady: helper version 13 saves the Urgent mark too. Before that the app keeps Urgent on the device.
    return res.status(200).json({ success: true, shared: true, urgentReady: !!answer.urgentReady, synced: String(answer.synced || ""), items: answer.items, marks: answer.marks || {} });
  }
  if (practice) {
    return res.status(200).json({ success: true, shared: false, snapshot: true, synced: SNAPSHOT_TAKEN, items: SNAPSHOT, marks: {} });
  }
  return res.status(200).json({ success: false, notReady: true });
}
