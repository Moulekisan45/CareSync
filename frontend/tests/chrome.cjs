const { spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await sleep(90);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function openChrome(profile) {
  const location = process.env.CARESYNC_CHROME_PATH || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find(existsSync);
  if (!location) throw new Error('Set CARESYNC_CHROME_PATH to a local Chrome or Chromium executable.');
  const chrome = spawn(location, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let chromeError;
  chrome.on('error', error => { chromeError = error; });
  const exit = new Promise(resolve => { chrome.once('exit', resolve); chrome.once('error', resolve); });
  let socket;
  try {
    const port = await until(() => {
      if (chromeError) throw chromeError;
      if (chrome.exitCode !== null) throw new Error('Chrome exited before opening DevTools.');
      try { return readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]; } catch { return null; }
    }, 'headless Chrome');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let seq = 0;
    const calls = new Map();
    const errors = [];
    const requestPaths = new Map();
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        // Navigation waits for response headers and renderer startup on hosted Chrome.
        const timeout = setTimeout(() => { calls.delete(id); reject(new Error('DevTools timed out for ' + method)); }, method === 'Page.navigate' ? 30000 : 5000);
        calls.set(id, message => {
          clearTimeout(timeout);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    socket.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      const args = data.params;
      if (calls.has(data.id)) {
        const done = calls.get(data.id);
        calls.delete(data.id);
        done(data);
      } else if (data.method === 'Runtime.exceptionThrown') {
        errors.push(args.exceptionDetails.exception?.description || args.exceptionDetails.text);
      } else if (data.method === 'Runtime.consoleAPICalled' && args.type === 'error') {
        errors.push(args.args.map(item => item.value || item.description).join(' '));
      } else if (data.method === 'Network.requestWillBeSent') {
        requestPaths.set(args.requestId, args.request.url);
      } else if (data.method === 'Network.responseReceived' && args.response.status >= 400) {
        errors.push(args.response.status + ' ' + args.response.url);
      } else if (data.method === 'Network.loadingFailed' && !args.canceled) {
        errors.push(args.errorText + ' ' + requestPaths.get(args.requestId));
      }
    });
    await Promise.all(['Runtime.enable', 'Network.enable', 'Page.enable'].map(method => send(method)));
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    return {
      send, evaluate, errors, until,
      async visit(url) {
        const navigation = await send('Page.navigate', { url });
        if (navigation.errorText) throw new Error('Navigation failed: ' + navigation.errorText);
        await until(() => evaluate('location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete"'), url);
      },
      async see(label) {
        try {
          await until(() => evaluate('document.body?.innerText.toLowerCase().includes(' + JSON.stringify(label.toLowerCase()) + ')'), label);
        } catch (error) {
          throw new Error(error.message + '\n' + await evaluate('document.body?.innerText'));
        }
      },
      click(label, selector = 'button') {
        return until(() => evaluate(`(() => {
          const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find(item =>
            !item.disabled && item.textContent.trim() === ${JSON.stringify(label)});
          if (!element) return false;
          element.click();
          return true;
        })()`), label);
      },
      fill(selector, value) {
        return until(() => evaluate(`(() => {
          const element = document.querySelector(${JSON.stringify(selector)});
          if (!element || element.disabled) return false;
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set.call(element,${JSON.stringify(String(value))});
          element.dispatchEvent(new Event('input',{bubbles:true}));
          element.dispatchEvent(new Event('change',{bubbles:true}));
          return element.value === ${JSON.stringify(String(value))};
        })()`), selector + ' field');
      },
      async close() {
        try { socket.send(JSON.stringify({ id: ++seq, method: 'Browser.close' })); } catch {}
        await Promise.race([exit, sleep(2000)]);
        if (chrome.exitCode === null) { chrome.kill(); await exit; }
        socket.close();
      }
    };
  } catch (error) {
    socket?.close();
    chrome.kill();
    throw error;
  }
}
module.exports = { openChrome };
