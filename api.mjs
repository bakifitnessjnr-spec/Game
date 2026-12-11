import { getDatabase } from "@netlify/database";

export const config = { path: "/api/*" };

const GEAR = {
  "wool-scarf":       { name: "Wool Scarf",         slot: "wear",    power: 0,  charm: 2, cheer: 1, rarity: "common" },
  "peppermint-hat":   { name: "Peppermint Hat",     slot: "head",    power: 1,  charm: 2, cheer: 0, rarity: "common" },
  "candy-cane-sword": { name: "Candy Cane Sword",   slot: "hand",    power: 4,  charm: 0, cheer: 0, rarity: "rare" },
  "sleigh-bells":     { name: "Sleigh Bells",       slot: "trinket", power: 0,  charm: 1, cheer: 4, rarity: "rare" },
  "golden-star":      { name: "Golden Star Topper", slot: "head",    power: 2,  charm: 4, cheer: 4, rarity: "epic" },
  "ugly-sweater":     { name: "Legendary Ugly Sweater", slot: "wear", power: 0, charm: 6, cheer: 0, rarity: "epic" },
  "coal-lump":        { name: "Lump of Coal",       slot: "trinket", power: -1, charm: -1, cheer: -1, rarity: "junk" },
};

const CLASS_BONUS = {
  "Elf Engineer":      { power: 1, charm: 0, cheer: 2 },
  "Reindeer Racer":    { power: 3, charm: 0, cheer: 0 },
  "Snow Sage":         { power: 0, charm: 2, cheer: 2 },
  "Gingerbread Rogue": { power: 1, charm: 3, cheer: -1 },
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const makeCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), b => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");

// Weighted drop: 60% common, 25% rare, 10% epic, 5% junk.
function pickDrop() {
  const r = Math.random();
  const tier = r < 0.6 ? "common" : r < 0.85 ? "rare" : r < 0.95 ? "epic" : "junk";
  const keys = Object.keys(GEAR).filter(k => GEAR[k].rarity === tier);
  return keys[Math.floor(Math.random() * keys.length)];
}

function computeStats(cls, items) {
  const s = { power: 10, charm: 10, cheer: 10 };
  for (const [k, v] of Object.entries(CLASS_BONUS[cls] || {})) s[k] += v;
  for (const it of items.filter(i => i.equipped)) {
    const g = GEAR[it.item_key];
    if (!g) continue;
    s.power += g.power; s.charm += g.charm; s.cheer += g.cheer;
  }
  return s;
}

async function findChar(db, code) {
  const [c] = await db.sql`SELECT id, name, class, share_code FROM characters WHERE share_code = ${code}`;
  if (!c) throw new Error("No character found with that code.");
  return c;
}

async function createCharacter(db, body) {
  const name = String(body.name || "").trim().slice(0, 24);
  const cls = String(body.cls || "");
  if (!name) throw new Error("Give your character a name.");
  if (!CLASS_BONUS[cls]) throw new Error("Pick a valid class.");
  const shareCode = makeCode();
  const [row] = await db.sql`INSERT INTO characters (name, class, share_code)
                             VALUES (${name}, ${cls}, ${shareCode})
                             RETURNING id, share_code`;
  await db.sql`INSERT INTO items (character_id, item_key) VALUES (${row.id}, ${"wool-scarf"})`;
  return json({ shareCode: row.share_code }, 201);
}

async function getCharacter(db, code) {
  const c = await findChar(db, code);
  const moments = await db.sql`SELECT text, created_at FROM moments
                               WHERE character_id = ${c.id} ORDER BY created_at DESC LIMIT 30`;
  const items = await db.sql`SELECT id, item_key, equipped FROM items
                             WHERE character_id = ${c.id} ORDER BY id`;
  const gifts = await db.sql`SELECT g.item_key, g.note, g.created_at, f.name AS from_name
                             FROM gifts g JOIN characters f ON f.id = g.from_id
                             WHERE g.to_id = ${c.id} ORDER BY g.created_at DESC LIMIT 20`;
  return json({
    character: { name: c.name, class: c.class, shareCode: c.share_code },
    stats: computeStats(c.class, items),
    moments,
    items: items.map(i => ({ id: i.id, equipped: i.equipped, item_key: i.item_key, ...GEAR[i.item_key] })),
    gifts: gifts.map(g => ({ ...g, name: GEAR[g.item_key]?.name, rarity: GEAR[g.item_key]?.rarity })),
  });
}

async function addMoment(db, code, body) {
  const text = String(body.text || "").trim().slice(0, 280);
  if (text.length < 5) throw new Error("Write a little more about that moment.");
  const c = await findChar(db, code);
  const drop = pickDrop();
  await db.sql`INSERT INTO moments (character_id, text) VALUES (${c.id}, ${text})`;
  await db.sql`INSERT INTO items (character_id, item_key) VALUES (${c.id}, ${drop})`;
  return json({ drop: { item_key: drop, ...GEAR[drop] } });
}

// Toggles equip state. Equipping replaces whatever is in the same slot.
async function toggleEquip(db, code, body) {
  const c = await findChar(db, code);
  const [item] = await db.sql`SELECT id, item_key, equipped FROM items
                              WHERE id = ${Number(body.itemId)} AND character_id = ${c.id}`;
  if (!item) throw new Error("You don't own that item.");
  if (item.equipped) {
    await db.sql`UPDATE items SET equipped = false WHERE id = ${item.id}`;
    return json({ ok: true, equipped: false });
  }
  const slot = GEAR[item.item_key].slot;
  for (const key of Object.keys(GEAR).filter(k => GEAR[k].slot === slot)) {
    await db.sql`UPDATE items SET equipped = false WHERE character_id = ${c.id} AND item_key = ${key}`;
  }
  await db.sql`UPDATE items SET equipped = true WHERE id = ${item.id}`;
  return json({ ok: true, equipped: true });
}

// Moves one unequipped item to another character in a single transaction.
async function gift(db, code, body) {
  const from = await findChar(db, code);
  const to = await findChar(db, String(body.toCode || "").trim().toUpperCase());
  if (to.id === from.id) throw new Error("You can't gift yourself. Where's the fun in that?");
  const note = String(body.note || "").trim().slice(0, 140);

  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT id, item_key FROM items WHERE id = $1 AND character_id = $2 AND equipped = false FOR UPDATE",
      [Number(body.itemId), from.id]
    );
    if (!rows[0]) throw new Error("Only unequipped items you own can be gifted.");
    await client.query("UPDATE items SET character_id = $1 WHERE id = $2", [to.id, rows[0].id]);
    await client.query(
      "INSERT INTO gifts (from_id, to_id, item_key, note) VALUES ($1, $2, $3, $4)",
      [from.id, to.id, rows[0].item_key, note]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return json({ ok: true });
}

export default async (req) => {
  const db = getDatabase();
  const parts = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  try {
    if (req.method === "GET" && parts[0] === "gear")
      return json({ gear: GEAR, classes: Object.keys(CLASS_BONUS) });

    if (req.method === "POST" && parts.length === 1 && parts[0] === "characters")
      return await createCharacter(db, await req.json());

    if (parts[0] === "characters" && parts[1]) {
      const code = parts[1].toUpperCase();
      const action = parts[2];
      if (req.method === "GET" && !action) return await getCharacter(db, code);
      if (req.method === "POST" && action === "moments") return await addMoment(db, code, await req.json());
      if (req.method === "POST" && action === "equip") return await toggleEquip(db, code, await req.json());
      if (req.method === "POST" && action === "gift") return await gift(db, code, await req.json());
    }
    return json({ error: "Not found" }, 404);
  } catch (err) {
    console.error(err);
    return json({ error: err.message || "Something went wrong." }, 400);
  }
};
