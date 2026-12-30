# Public sources that answer a program without a key

Each takes a plain request and gives JSON, unless it says otherwise. Entries go stale: when one fails, look at its own documentation. Say who you are only in general terms, never with the user's name or address.

| For | Where | Ask like this |
| --- | --- | --- |
| Papers of all fields, citations both ways | OpenAlex (limits requests without a free key; then use Crossref) | `https://api.openalex.org/works?search=heat+pump&per-page=25` |
| Papers by DOI, references | Crossref | `https://api.crossref.org/works?query=heat+pump&rows=20` |
| Preprints | arXiv (Atom) | `https://export.arxiv.org/api/query?search_query=all:heat+AND+all:pump&max_results=20` |
| Medicine | PubMed | `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&term=…` |
| Trials | ClinicalTrials.gov | `https://clinicaltrials.gov/api/v2/studies?query.term=…` |
| Countries over time | World Bank | `https://api.worldbank.org/v2/country/CN/indicator/NY.GDP.MKTP.CD?format=json&per_page=100` |
| Things and their relations | Wikidata | `https://query.wikidata.org/sparql?format=json&query=…` |
| Events, as pointers to sources | Wikipedia | `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srsearch=…` |
| Code and issues | GitHub | `https://api.github.com/search/repositories?q=…` |
| Pages as they were | Wayback Machine | `https://archive.org/wayback/available?url=…&timestamp=20200101` |
