const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const siteUrl = process.env.HEALTH_CHECK_URL || "https://apap009.github.io/Step009/";

class Element {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.value = "";
    this.className = "";
    this._textContent = "";
  }

  get textContent() {
    return this._textContent + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this._textContent = String(value);
    this.children = [];
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  replaceChildren(...nodes) {
    this._textContent = "";
    this.children = [...nodes];
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners[type] || []) {
      listener({ target: this, ...event });
    }
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}

async function getHtml() {
  if (process.env.HEALTH_CHECK_HTML) {
    return fs.readFileSync(process.env.HEALTH_CHECK_HTML, "utf8");
  }

  const response = await fetch(siteUrl, { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, `Website returned HTTP ${response.status}: ${siteUrl}`);
  const html = await response.text();
  assert.match(html, /<title>สร้างเลขวิน<\/title>/, "Website title is missing");
  return html;
}

function createPage(html) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, "Website calculator script is missing");

  const elements = new Map(
    ["digits", "count", "results", "reset", "selectedDigits"]
      .map((id) => [id, new Element(id === "digits" ? "input" : "div")])
  );
  const timers = new Map();
  let nextTimerId = 1;

  const document = {
    body: new Element("body"),
    getElementById(id) {
      return elements.get(id);
    },
    createElement(tagName) {
      return new Element(tagName);
    },
    createTextNode(text) {
      const node = new Element("#text");
      node.textContent = text;
      return node;
    },
    execCommand() {
      return true;
    }
  };

  const context = {
    document,
    navigator: {},
    window: { isSecureContext: false },
    setTimeout(callback) {
      const id = nextTimerId++;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    }
  };

  vm.runInNewContext(script[1], context, { timeout: 5000 });

  return {
    elements,
    runTimers() {
      const callbacks = [...timers.values()];
      timers.clear();
      callbacks.forEach((callback) => callback());
    }
  };
}

function getOutput(page) {
  return page.elements.get("results").children.map((card) => card.children[1].textContent);
}

async function main() {
  const html = await getHtml();
  const page = createPage(html);
  const { elements } = page;

  assert.equal(elements.get("digits").value, "", "Input should be empty at startup");
  assert.equal(elements.get("selectedDigits").textContent, "", "Selected numbers should be empty at startup");
  assert.equal(elements.get("count").textContent, "0 ตัว", "Initial number count should be zero");
  assert.deepEqual(getOutput(page), ["", "", "", ""], "Results should be empty at startup");

  const input = elements.get("digits");
  input.value = "00112233";
  input.dispatch("input");
  page.runTimers();

  assert.equal(elements.get("count").textContent, "4 ตัว", "Repeated digits should count once");
  assert.equal(elements.get("selectedDigits").textContent, "00112233เลขซ้ำ: 0, 1, 2, 3");
  assert.equal(input.value, "", "Input should clear after calculation");
  assert.deepEqual(getOutput(page), [
    "01, 02, 03, 12, 13, 23",
    "00, 01, 02, 03, 11, 12, 13, 22, 23, 33",
    "012, 013, 023, 123",
    "000, 001, 002, 003, 011, 012, 013, 022, 023, 033, 111, 112, 113, 122, 123, 133, 222, 223, 233, 333"
  ], "Duplicate-digit results differ from expected");

  input.value = "012345678";
  input.dispatch("input");
  page.runTimers();
  assert.equal(elements.get("count").textContent, "9 ตัว");
  assert.deepEqual(getOutput(page).map((numbers) => numbers.split(", ").length), [36, 45, 84, 165]);

  elements.get("reset").dispatch("click");
  assert.equal(input.value, "", "Reset should clear input");
  assert.equal(elements.get("selectedDigits").textContent, "", "Reset should clear selected numbers");
  assert.equal(elements.get("count").textContent, "0 ตัว");
  assert.deepEqual(getOutput(page), ["", "", "", ""], "Reset should clear all result groups");

  console.log(`Health check passed for ${siteUrl}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
