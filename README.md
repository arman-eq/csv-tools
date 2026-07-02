# csvtools

[https://arman-eq.github.io/csv-tools/](https://arman-eq.github.io/csv-tools/)

A tiny, **local-only** web tool for taking a sample of a CSV or JSON file. Drop in a
file, pick how many rows you want and which slice to keep — **head**, **tail**, or a
**random** sample — then download the result. The column header always comes along.

Everything runs in your browser using the File API. Your data is never uploaded to a
server, there is no backend, no tracking, and no build step. You can run it offline.

## Features

- Read **CSV**, **TSV**, **JSON** (array of objects, or an object wrapping one array),
  and **NDJSON** (newline-delimited JSON). The delimiter is auto-detected.
- Keep the **first n** rows, the **last n** rows, or a **random** sample of n rows.
- The first row of a CSV is treated as the header and is always included.
- **Convert on export**: download as the original format, or switch between CSV and JSON.
- A live command line and a slice minimap show exactly what your download will contain.
- Robust CSV handling: quoted fields, escaped quotes (`""`), and commas or newlines
  inside quotes are all parsed and re-serialized correctly.

## Run it locally

It is plain HTML, CSS, and JavaScript, so any static server works:

```sh
# from the project folder
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` directly from disk also works in most browsers.

## Deploy to GitHub Pages

1. Create a repository and push these files to the default branch (e.g. `main`).
2. In the repository, go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, pick
   `main` and the `/ (root)` folder, then **Save**.
4. Your tool will be live at `https://<your-user>.github.io/<repo>/` within a minute or two.

The `.nojekyll` file tells Pages to serve the files as-is.

## Files

- `index.html` — markup
- `styles.css` — styling
- `app.js` — all parsing, sampling, and export logic
- `samples/` — small example files to try

## Notes on sampling

- For **head** and **tail**, rows keep their original order.
- For **random**, n distinct rows are drawn and presented in their original order, so the
  sample is easy to read. Use **re-roll** to draw a new one.
- The row count never includes the CSV header — it counts data rows (or JSON records).
