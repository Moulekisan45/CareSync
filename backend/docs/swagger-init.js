const docs = document.getElementById('swagger-ui');
const labelServer = new MutationObserver(() => {
  const server = docs.querySelector('#servers');
  if (server && !server.getAttribute('aria-label')) server.setAttribute('aria-label', 'API server');
});
labelServer.observe(docs, { childList: true, subtree: true });

SwaggerUIBundle({
  url: '/api/openapi.json',
  dom_id: '#swagger-ui',
  validatorUrl: null,
  persistAuthorization: false,
  deepLinking: false,
  displayRequestDuration: true,
  showExtensions: true
});
