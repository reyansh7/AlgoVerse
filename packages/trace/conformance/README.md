# Cross-language Trace conformance

Golden Trace fixtures proving Python / C++ / Java emitters reduce to equivalent frames.

## Layout

- `golden/` — normalized Trace JSON (array bubble sort)
- Emitters should match semantic frames (ignore timestamps / description wording optionally)

## Check

```bash
npm run test -w @algoverse/trace
node packages/trace/conformance/check.mjs
```
