import * as pagefind from './pagefind/pagefind.js';

const form = document.querySelector('[role="search"]');
const query = document.querySelector('#query');
const browse = document.querySelector('#browse');
const status = document.querySelector('#search-status');
const list = document.querySelector('#results');
const more = document.querySelector('#more-results');
const pageSize = 20;
const count = new Intl.NumberFormat('ja-JP');
const configured = pagefind.options({ baseUrl: new URL('./', import.meta.url).pathname });
let current;

async function showResults(search) {
  const offset = list.childElementCount;
  const matches = search.results.slice(offset, offset + pageSize);
  more.disabled = true;
  try {
    const results = await Promise.all(matches.map((match) => match.data()));
    if (search !== current) return;
    for (const result of results) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = result.url;
      link.textContent = result.meta.title || '無題の会話';
      const excerpt = document.createElement('p');
      excerpt.textContent = result.plain_excerpt || '';
      item.append(link, excerpt);
      list.append(item);
    }
    list.hidden = !list.childElementCount;
    more.hidden = list.childElementCount >= search.results.length;
  } catch {
    if (search === current) status.textContent = '検索結果の読み込みに失敗しました。';
  } finally {
    if (search === current) more.disabled = false;
  }
}

async function runSearch(term) {
  const search = { results: [] };
  current = search;
  const url = new URL(location.href);
  if (term) url.searchParams.set('q', term);
  else url.searchParams.delete('q');
  history.replaceState(null, '', url);

  list.replaceChildren();
  list.hidden = true;
  more.hidden = true;
  status.hidden = !term;
  browse.hidden = Boolean(term);
  if (!term) return;

  status.textContent = '検索中…';
  try {
    await configured;
    const response = await pagefind.search(term);
    if (search !== current) return;
    search.results = response.results;
    status.textContent = search.results.length
      ? `${count.format(search.results.length)} 件の検索結果`
      : '該当する会話はありません。';
    await showResults(search);
  } catch {
    if (search === current) status.textContent = '検索インデックスを読み込めませんでした。';
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void runSearch(query.value.trim());
});
query.addEventListener('input', () => {
  if (!query.value) void runSearch('');
});
more.addEventListener('click', () => void showResults(current));

query.value = new URLSearchParams(location.search).get('q') ?? '';
if (query.value.trim()) void runSearch(query.value.trim());
