// Lets Node run app modules (src/lib) in tests: maps the @core/ and @/ aliases
// and adds the .ts extension Vite infers.  node --import ./scripts/app-resolver.mjs …
import { register } from 'node:module'

register('data:text/javascript,' + encodeURIComponent(`
  const root = ${JSON.stringify(new URL('../', import.meta.url).href)}
  export async function resolve(spec, context, next) {
    if (spec.startsWith('@core/')) spec = root + 'core/' + spec.slice(6)
    else if (spec.startsWith('@/')) spec = root + 'src/' + spec.slice(2)
    if ((spec.startsWith('.') || spec.startsWith('file:')) && !/\\.[cm]?[jt]s$|\\.json$/.test(spec)) {
      try { return await next(spec + '.ts', context) } catch {}
    }
    return next(spec, context)
  }
`))
