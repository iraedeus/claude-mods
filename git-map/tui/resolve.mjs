// Lets node run the plugin's TypeScript as is: relative imports written
// without an extension (as the hooks module writes them) resolve to `.ts`.
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context)
  } catch (err) {
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../')
    if (isRelative && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context)
    throw err
  }
}
