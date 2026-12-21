// Reads public GitHub data and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const dir = new URL('.', import.meta.url);
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN not set: skipping fetch, cards will show sample data.');
  process.exit(0);
}
const { username } = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));

const query = `query($login:String!){ user(login:$login){
  followers{totalCount}
  repositories(ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false, first:100){
    totalCount
    nodes{ stargazerCount languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } } }
  }
  contributionsCollection{
    totalCommitContributions totalPullRequestContributions totalIssueContributions restrictedContributionsCount
    contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
  }
}}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
  body: JSON.stringify({ query, variables: { login: username } }),
});
const json = await res.json();
if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json));
const u = json.data.user;
const c = u.contributionsCollection;

const langs = {};
for (const r of u.repositories.nodes)
  for (const e of r.languages.edges) {
    langs[e.node.name] ??= { size: 0, color: e.node.color || '#888888' };
    langs[e.node.name].size += e.size;
  }

const data = {
  fetchedAt: new Date().toISOString(),
  stats: {
    commits: c.totalCommitContributions + c.restrictedContributionsCount,
    prs: c.totalPullRequestContributions,
    issues: c.totalIssueContributions,
    stars: u.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
    repos: u.repositories.totalCount,
    followers: u.followers.totalCount,
  },
  languages: Object.entries(langs).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.size - a.size),
  totalContributions: c.contributionCalendar.totalContributions,
  days: c.contributionCalendar.weeks.flatMap(w => w.contributionDays).map(d => [d.date, d.contributionCount]),
};
// Hugging Face: public models of each account in config.huggingface (no token needed)
const { huggingface = [] } = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
data.hf = [];
for (const author of huggingface) {
  const r = await fetch(`https://huggingface.co/api/models?author=${encodeURIComponent(author)}&limit=500`);
  if (r.ok) data.hf.push(...(await r.json()).map(m => ({ id: m.id, downloads: m.downloads ?? 0, likes: m.likes ?? 0, task: m.pipeline_tag ?? '' })));
}
await mkdir(new URL('data/', dir), { recursive: true });
await writeFile(new URL('data/github.json', dir), JSON.stringify(data));
console.log(`Saved data: ${data.stats.repos} repos, ${data.totalContributions} contributions.`);
