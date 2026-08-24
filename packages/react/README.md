# @algoverse/react

React adapter over `@algoverse/scene`. The Next.js app remains the primary
consumer; this package is the public renderer entry for embedders.

Structure renderers live in the app today and import SceneGraph layout from
`@algoverse/scene` — they never branch on algorithm names.
