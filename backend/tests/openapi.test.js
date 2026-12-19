const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';
const { startIsolatedApp } = require('./helpers/testEnv');
const spec = require('../docs/openapi.json');

test('OpenAPI covers the registered business API methods and paths', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const actual = new Set(['GET /health']);
  for (const [, prefix, binding] of source.matchAll(/app\.use\('([^']+)', (\w+)\);/g)) {
    if (binding === 'apiDocs') continue;
    const declaration = source.match(new RegExp("const " + binding + " = require\\('([^']+)'\\)"));
    if (!declaration) continue;
    const router = require(path.resolve(__dirname, '..', declaration[1]));
    for (const { route } of router.stack) {
      if (!route) continue;
      const routePath = (prefix.replace(/^\/api/, '') + (route.path === '/' ? '' : route.path))
        .replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(route.methods)) actual.add(method.toUpperCase() + ' ' + routePath);
    }
  }
  const documented = new Set();
  for (const [route, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      documented.add(method.toUpperCase() + ' ' + route);
      assert.ok(operation.summary && operation.responses && Array.isArray(operation.security));
      const pathParameters = (operation.parameters || []).filter(parameter => parameter.in === 'path');
      assert.deepEqual(pathParameters.map(parameter => parameter.name).sort(),
        [...route.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort());
      assert.ok(pathParameters.every(parameter => parameter.required));
    }
  }
  assert.deepEqual([...documented].sort(), [...actual].sort());
});

test('interactive docs stay local and respect the API authorization and environment gates', async t => {
  const { request, baseUrl } = await startIsolatedApp(t, 'caresync-api-docs-', { memory: true });
  const originalMode = process.env.NODE_ENV;
  const originalSetting = process.env.CARESYNC_ENABLE_API_DOCS;
  t.after(() => {
    process.env.NODE_ENV = originalMode;
    if (originalSetting === undefined) delete process.env.CARESYNC_ENABLE_API_DOCS;
    else process.env.CARESYNC_ENABLE_API_DOCS = originalSetting;
  });

  process.env.CARESYNC_ENABLE_API_DOCS = 'true';
  const response = await request('GET', '/openapi.json');
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, spec);
  const html = await fetch(baseUrl + '/api/docs');
  assert.equal(html.status, 200);
  assert.match(await html.text(), /CareSync interactive API documentation/);
  const script = await fetch(baseUrl + '/api/docs/init.js');
  assert.match(await script.text(), /validatorUrl: null/);
  assert.equal((await fetch(baseUrl + '/api/docs/assets/swagger-ui-bundle.js')).status, 200);

  const health = await request('GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  const doctors = await request('GET', '/doctors');
  assert.equal(doctors.status, 200);
  assert.ok(Array.isArray(doctors.data.doctors));
  assert.equal((await request('GET', '/admin/users')).status, 401);
  assert.equal((await request('POST', '/auth/login', { body: {} })).status, 400);

  process.env.CARESYNC_ENABLE_API_DOCS = 'false';
  assert.equal((await request('GET', '/openapi.json')).status, 404);
  process.env.CARESYNC_ENABLE_API_DOCS = 'true';
  process.env.NODE_ENV = 'production';
  assert.equal((await request('GET', '/openapi.json')).status, 404);
  assert.equal((await fetch(baseUrl + '/api/docs/assets/swagger-ui-bundle.js')).status, 404);
  assert.equal((await fetch(baseUrl + '/api/DOCS')).status, 404);
  assert.equal((await request('GET', '/OPENAPI.JSON')).status, 404);
  assert.equal((await request('GET', '/health')).status, 200);
});
