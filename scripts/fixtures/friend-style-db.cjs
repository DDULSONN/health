/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
module.exports = async function database() {
  const db = new PGlite();
  const sql = fs.readFileSync(path.join(__dirname, "../../supabase/sql/friend_style.sql"), "utf8");
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table profiles(user_id uuid primary key,role text default 'user');
    create table dating_cards(owner_user_id uuid);
    create table dating_1on1_cards(user_id uuid);
    create table dating_1on1_match_proposals(source_user_id uuid,source_selected_at timestamptz);
    grant select on all tables in schema public to service_role;
  `);
  await db.exec(sql);
  await db.exec(sql);
  await db.exec("set role service_role");
  async function rpc(name, args) {
    if (!["friend_style_action", "admin_friend_style_summary"].includes(name)) throw Error("unexpected RPC");
    const fields = Object.keys(args).map((key, i) => {
      if (!/^p_[a-z]+$/.test(key)) throw Error("unexpected field");
      return key + " => $" + (i + 1);
    });
    const data = await db.query("select public." + name + "(" + fields.join(",") + ") as data", Object.values(args));
    return data.rows[0].data;
  }
  return { db, rpc };
};
