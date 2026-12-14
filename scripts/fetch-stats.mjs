// Fetches LeetCode + GitHub contribution stats and writes stats.json (run by the GitHub Action).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const GH_USER = process.env.GH_USER || "aaditya755";
const LC_USER = process.env.LC_USER || "Aditya_Inamke";
const TOKEN = process.env.GH_TOKEN || "";

let out = {};
if (existsSync("stats.json")) { try { out = JSON.parse(readFileSync("stats.json", "utf8")); } catch {} }

async function leetcode() {
  const query = `query($u:String!){ matchedUser(username:$u){ profile{ ranking } submitStatsGlobal{ acSubmissionNum{ difficulty count } } } }`;
  const r = await fetch("https://leetcode.com/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: `https://leetcode.com/u/${LC_USER}/`, "User-Agent": "Mozilla/5.0 (portfolio-stats)" },
    body: JSON.stringify({ query, variables: { u: LC_USER } }),
  });
  if (!r.ok) throw new Error("LeetCode HTTP " + r.status);
  const j = await r.json();
  const m = j?.data?.matchedUser;
  if (!m) throw new Error("LeetCode user not found");
  const n = Object.fromEntries(m.submitStatsGlobal.acSubmissionNum.map(x => [x.difficulty, x.count]));
  return { total: n.All, easy: n.Easy, medium: n.Medium, hard: n.Hard, ranking: m.profile?.ranking ?? null };
}

async function contributions() {
  if (!TOKEN) throw new Error("no GH_TOKEN");
  const query = `query($u:String!){ user(login:$u){ contributionsCollection{ contributionCalendar{ weeks{ contributionDays{ date contributionCount contributionLevel } } } } } }`;
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "portfolio-stats" },
    body: JSON.stringify({ query, variables: { u: GH_USER } }),
  });
  if (!r.ok) throw new Error("GitHub HTTP " + r.status);
  const j = await r.json();
  const weeks = j?.data?.user?.contributionsCollection?.contributionCalendar?.weeks;
  if (!weeks) throw new Error("no calendar: " + JSON.stringify(j.errors || j).slice(0, 200));
  const lvl = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
  return weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount, level: lvl[d.contributionLevel] ?? 0 }));
}

// PRs by other people that I reviewed OR commented on (union, de-duplicated).
async function reviewed() {
  if (!TOKEN) throw new Error("no GH_TOKEN");
  const own = process.env.EXCLUDE_OWN === "false" ? "" : ` -user:${GH_USER}`;
  const gql = `query($q:String!,$after:String){ search(query:$q,type:ISSUE,first:100,after:$after){ pageInfo{hasNextPage endCursor} nodes{ ... on PullRequest{ id } } } }`;
  async function ids(q) {
    const set = new Set(); let after = null;
    for (let page = 0; page < 10; page++) {
      const r = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "portfolio-stats" },
        body: JSON.stringify({ query: gql, variables: { q, after } }),
      });
      if (!r.ok) throw new Error("GitHub HTTP " + r.status);
      const j = await r.json();
      const s = j?.data?.search;
      if (!s) throw new Error("no search: " + JSON.stringify(j.errors || j).slice(0, 200));
      s.nodes.forEach(n => n?.id && set.add(n.id));
      if (!s.pageInfo.hasNextPage) break;
      after = s.pageInfo.endCursor;
    }
    return set;
  }
  const a = await ids(`is:pr reviewed-by:${GH_USER} -author:${GH_USER}${own}`);
  const b = await ids(`is:pr commenter:${GH_USER} -author:${GH_USER}${own}`);
  const all = new Set([...a, ...b]);
  return { total: all.size, reviewedOnly: a.size, commentedOnly: b.size };
}

// Each part is independent: if one fails, the previous value stays.
for (const [key, fn] of [["leetcode", leetcode], ["contributions", contributions], ["reviewed", reviewed]]) {
  try { out[key] = await fn(); console.log("updated", key); }
  catch (e) { console.warn("kept old", key, "-", e.message); }
}
out.updated = new Date().toISOString();
writeFileSync("stats.json", JSON.stringify(out, null, 1) + "\n");
