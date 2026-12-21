// Node module hook: resolve `react` to the stub above.
export async function resolve(specifier, context, next) {
  if (specifier === 'react') return { url: new URL('./react-stub.mjs', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
