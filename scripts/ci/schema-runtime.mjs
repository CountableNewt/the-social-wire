// Schema tasks drain the already accepted deployment for 300 seconds. During
// cutover either stable alias pair can still point to the six native services.
// Never combine the layouts, or restore a different layout for the same source.
const previousServices = ['reader', 'publishing', 'scheduling', 'analytics', 'integrations', 'maintenance'];

export function acceptedRuntimeLayout(services) {
  if (!Array.isArray(services) || services.filter(service => service?.name === 'web' && service.root === 'apps/web').length !== 1) {
    throw new Error('Expected exactly one retained Web service.');
  }
  const legacy = services.length === previousServices.length + 1;
  const names = legacy ? previousServices : ['appview'];
  if (services.length !== names.length + 1) throw new Error('Unexpected retained AppView service count.');
  for (const name of names) {
    const service = services.find(item => item?.name === name);
    const container = !legacy && service?.runtime === 'container';
    const entrypoint = container ? 'Dockerfile.appview.accepted' : `cmd/${name}/main.go`;
    if (service?.root !== 'services/appview' || service.entrypoint !== entrypoint ||
      (!container && (service.framework !== 'go' || (service.runtime != null && service.runtime !== 'go'))) ||
      Object.keys(service.functions ?? {}).length !== 1 || service.functions[entrypoint]?.maxDuration !== 300) {
      throw new Error('Retained AppView services must use known entrypoints and a 300 second duration bound.');
    }
  }
  if (legacy) return 'legacy';
  return services.some(service => service.name === 'appview' && service.runtime === 'container') ? 'container' : 'go';
}
