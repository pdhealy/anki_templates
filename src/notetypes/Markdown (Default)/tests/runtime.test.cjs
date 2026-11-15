const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");

const root = path.resolve(__dirname, "..");
const front = fs.readFileSync(path.join(root, "front.html"), "utf8");
const back = fs.readFileSync(path.join(root, "back.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styling.css"), "utf8");
const noteFields = {
  "Seq_#": "",
  Resource: "",
  Category: "",
  Front: "",
  Back: "",
  Code: "",
  Output: "",
};
const script = (html) => html.match(/<script>([\s\S]*?)<\/script>/)[1];
const read = (file) => fs.readFileSync(path.join(__dirname, "node_modules", file), "utf8");
const commonJS = (source, target) =>
  `(function () { var module = { exports: {} }; var exports = module.exports;
  ${source}
  (${target})(module.exports); })();`;

const fixtures = {
  "_markdown-it.min.js": read("markdown-it/dist/markdown-it.min.js"),
  "_markdown-it-mark.js": read("markdown-it-mark/dist/markdown-it-mark.min.js"),
  "_katex.min.js": read("katex/dist/katex.min.js"),
  "_katex.min.css": read("katex/dist/katex.min.css"),
  "_markdown-it-texmath.js": read("markdown-it-texmath/texmath.js"),
  "_highlight.js": commonJS(
    read("highlight.js/lib/core.js"),
    "function (value) { window.hljs = value; }",
  ) + commonJS(
    read("highlight.js/lib/languages/javascript.js"),
    "function (value) { hljs.registerLanguage('javascript', value); }",
  ),
  "_mermaid.min.js": read("mermaid/dist/mermaid.min.js"),
};
for (const language of ["dockerfile", "sql", "yaml"]) {
  fixtures[`_highlight-${language}.js`] = commonJS(
    read(`highlight.js/lib/languages/${language}.js`),
    `function (value) { hljs.registerLanguage('${language}', value); }`,
  );
}

const remoteNames = {
  "markdown-it.min.js": "_markdown-it.min.js",
  "markdown-it-mark.min.js": "_markdown-it-mark.js",
  "katex.min.js": "_katex.min.js",
  "katex.min.css": "_katex.min.css",
  "texmath.js": "_markdown-it-texmath.js",
  "highlight.min.js": "_highlight.js",
  "dockerfile.min.js": "_highlight-dockerfile.js",
  "sql.min.js": "_highlight-sql.js",
  "yaml.min.js": "_highlight-yaml.js",
  "mermaid.min.js": "_mermaid.min.js",
};

function escapeHTML(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function expand(template, fields) {
  for (const match of template.matchAll(/{{([#^/]?)([^{}]+)}}/g)) {
    const name = match[2];
    assert.ok(Object.hasOwn(fields, name), `Unknown note field: ${name}`);
  }
  return template
    .replace(/<script>[\s\S]*?<\/script>/g, "")
    .replace(/{{#(\w+)}}([\s\S]*?){{\/\1}}/g, (_, key, body) => fields[key] ? body : "")
    .replace(/{{([^{}]+)}}/g, (_, key) => escapeHTML(fields[key] || ""));
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function setup(t, fields = {}, options = {}) {
  for (const name of Object.keys(fields)) {
    assert.ok(Object.hasOwn(noteFields, name), `Unknown fixture field: ${name}`);
  }
  fields = { ...noteFields, ...fields };
  const frontHTML = expand(front, fields);
  const html = options.back
    ? expand(back.replace("{{FrontSide}}", "FRONT_SIDE"), fields).replace("FRONT_SIDE", frontHTML)
    : frontHTML;
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${css}</style></head><body class="card"><div id="qa">${html}</div></body></html>`,
    { url: "https://anki.test/", runScripts: "outside-only", pretendToBeVisual: true },
  );
  t.after(() => dom.window.close());
  const window = dom.window;
  window.structuredClone = structuredClone;
  const requests = [];
  const warnings = [];
  const errors = [];
  window.console.warn = (...args) => warnings.push(args.join(" "));
  if (options.fastTimeout) {
    const setTimeout = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay) => setTimeout(callback, delay === 15000 ? 5 : delay);
  }
  const append = window.document.head.appendChild.bind(window.document.head);
  window.document.head.appendChild = function (node) {
    append(node);
    const url = node.getAttribute("src") || node.getAttribute("href");
    if (!url) return node;
    const name = path.posix.basename(new URL(url, window.location.href).pathname);
    const key = remoteNames[name] || name;
    requests.push({ url, key });
    Promise.resolve().then(async () => {
      const response = options.asset ? await options.asset({ url, key, window }) : {};
      if (response?.hang) return;
      if (response?.fail || !(key in fixtures)) {
        node.dispatchEvent(new window.Event("error"));
        return;
      }
      try {
        if (node.tagName === "SCRIPT") {
          new vm.Script(response?.body ?? fixtures[key], { filename: url })
            .runInContext(dom.getInternalVMContext());
        }
      } catch (error) {
        errors.push(error);
      }
      node.dispatchEvent(new window.Event("load"));
    }).catch((error) => {
      errors.push(error);
      node.dispatchEvent(new window.Event("error"));
    });
    return node;
  };
  if (options.prepare) options.prepare(window);
  window.eval(script(front).replace("runtime.init({", "window.frontReady = runtime.init({"));
  if (options.back) {
    window.eval(script(back).replace(
      "window.MarkdownCustomRuntime.init({",
      "window.backReady = window.MarkdownCustomRuntime.init({",
    ));
  }
  return {
    window,
    document: window.document,
    requests,
    warnings,
    errors,
    ready: Promise.all([window.frontReady, window.backReady]),
    init: (fields) => window.MarkdownCustomRuntime.init({ side: "test", fields }),
  };
}

test("template expansion rejects nonexistent fields, including conditional references", () => {
  assert.throws(() => expand("{{Usage}}", noteFields), /Unknown note field: Usage/);
  assert.throws(
    () => expand("{{#Usage}}Example{{/Usage}}", noteFields),
    /Unknown note field: Usage/,
  );
});

test("front and back render without a Usage field; blank existing optional fields are omitted", async (t) => {
  const card = setup(t, { Front: "**Question**", Back: "*Answer*", Resource: "Book" }, { back: true });
  await card.ready;
  assert.equal(card.document.querySelector("#front strong").textContent, "Question");
  assert.equal(card.document.querySelector("#back em").textContent, "Answer");
  assert.equal(card.document.querySelector("#header").textContent, "Book");
  assert.equal(card.document.querySelector("#code, #usage, #output, .label"), null);
  assert.deepEqual(card.requests.map((request) => request.key), ["_markdown-it.min.js"]);
  assert.deepEqual(card.warnings, []);
});

test("language extensions wait for the core and multiline highlighting retains semantic code", async (t) => {
  const source = "/* first\nsecond */\nconst value = 1;\n";
  const card = setup(t, {
    Front: "```javascript\n" + source + "```",
    Back: "```postgresql\nSELECT 1;\n```",
    Code: "```docker\nFROM alpine\n```",
    Output: "```yml\nkey: true\n```",
  }, {
    back: true,
    asset: async ({ key, window }) => {
      if (key === "_highlight.js") await new Promise((resolve) => setTimeout(resolve, 10));
      if (/^_highlight-/.test(key)) assert.ok(window.hljs, "extension loaded before core");
    },
  });
  await card.ready;
  const code = card.document.querySelector("#front pre > code");
  assert.equal(code.textContent, source);
  assert.equal(code.querySelector(".hljs-comment").textContent, "/* first\nsecond */");
  assert.equal(card.document.querySelector("#front .line-num").textContent, "1\n2\n3");
  assert.equal(card.document.querySelector("#front .line-num").getAttribute("aria-hidden"), "true");
  for (const id of ["back", "code", "output"]) {
    assert.ok(card.document.querySelector(`#${id} .hljs-keyword, #${id} .hljs-attr`));
  }
  assert.equal(card.requests.filter((request) => request.key === "_highlight.js").length, 1);
  assert.deepEqual(card.errors, []);
  assert.deepEqual(card.warnings, []);
});

test("CommonMark fences, inline code, indentation and literal whitespace are preserved", async (t) => {
  const literal = "\tvalue\u00a0\u2002\u2003 $$50%$$ ==raw==\n```\n    - literal\n";
  const card = setup(t, {
    Front: "````text\n" + literal + "````\n\n`$$20%$$`\n\n    - indented code\n\n- outer\n\n  continuation\n\n  - nested",
  });
  await card.ready;
  const blocks = card.document.querySelectorAll("pre > code");
  assert.equal(blocks[0].textContent, literal);
  assert.equal(blocks[1].textContent, "- indented code\n");
  assert.equal(card.document.querySelector("p > code").textContent, "$$20%$$");
  assert.ok(card.document.querySelector("ul ul"));
  assert.ok(!card.requests.some(({ key }) => /katex|texmath|mark\.js/.test(key)));
});

test("math and marking load on demand and percentage conversion is restricted to display math", async (t) => {
  const card = setup(t, {
    Front: "==important==\n\n$$50% + 25\\%$$\n\n`$$50%$$`\n\n$x^2$",
  });
  await card.ready;
  assert.equal(card.document.querySelector("mark").textContent, "important");
  assert.equal(card.document.querySelector("p > code").textContent, "$$50%$$");
  assert.equal(card.document.querySelectorAll(".katex").length, 2);
  assert.equal(card.document.querySelector(".katex-error"), null);
  assert.equal(
    card.document.querySelector("annotation").textContent,
    "50\\% + 25\\%",
  );
  assert.deepEqual(card.warnings, []);
});

test("the exported accuracy equations render as fractions without console.warn on AnkiMobile", async (t) => {
  const equations = [
    String.raw`\\text{Accuracy} = \\frac{\\text{correct predictions}} {\\text{correct predictions + incorrect predictions }}`,
    String.raw`\\text{Accuracy} = \\frac{\\text{40}} {\\text{40 + 10}} = \\text{80%}`,
    String.raw`\\text{Accuracy} = \\frac{\\text{correct predictions}} {\\text{correct predictions + incorrect predictions }}`,
    String.raw`\\text{Accuracy} = \\frac{\\text{TP} + \\text{TN}} {\\text{TP} + \\text{TN} + \\text{FP} + \\text{FN}}`,
  ];
  const card = setup(t, {}, {
    back: true,
    prepare: (window) => {
      window.console.warn = undefined;
      window.document.querySelector("#back").innerHTML = equations.map(
        (equation) => "That is: $$" + equation + "$$",
      ).join("<br><br>");
    },
  });
  await card.ready;
  assert.equal(card.document.querySelectorAll("#back .katex").length, 4);
  assert.equal(card.document.querySelectorAll("#back math mfrac").length, 4);
  assert.equal(card.document.querySelector(".katex-error"), null);
  assert.ok(card.document.querySelectorAll("#back annotation")[1].textContent.includes(String.raw`\text{80\%}`));
  assert.ok(!card.document.querySelector("#back").textContent.includes("console.warn"));
  assert.deepEqual(card.errors, []);
});

test("KaTeX non-strict warnings use the available logger instead of crashing", async (t) => {
  const messages = [];
  const card = setup(t, { Front: String.raw`$$a\\b$$` }, {
    prepare: (window) => {
      window.console.warn = undefined;
      window.console.log = (...args) => messages.push(args.join(" "));
    },
  });
  await card.ready;
  assert.ok(card.document.querySelector(".katex"));
  assert.equal(card.document.querySelector(".katex-error"), null);
  assert.ok(messages.some((message) => message.includes("newLineInDisplayMode")));
});

test("math compatibility preserves native LaTeX commands, aligned rows, and literal code", async (t) => {
  const aligned = String.raw`\begin{aligned} a &= \frac{1}{2} \\ b &= 2 \end{aligned}`;
  const literal = String.raw`\\text{Accuracy} = \\frac{1}{2}`;
  const card = setup(t, {
    Front: "$$" + aligned + "$$\n\n```latex\n" + literal + "\n```\n\n`" + literal + "`",
  });
  await card.ready;
  assert.equal(card.document.querySelector("annotation").textContent, aligned);
  assert.equal(card.document.querySelectorAll("math mtr").length, 2);
  assert.equal(card.document.querySelector("pre > code").textContent, literal + "\n");
  assert.equal(card.document.querySelector("p > code").textContent, literal);
  assert.equal(card.document.querySelector(".katex-error"), null);
});

test("math compatibility still exposes invalid LaTeX as an error", async (t) => {
  const card = setup(t, { Front: String.raw`$$\frac{1}$$` }, {
    prepare: (window) => { window.console.warn = undefined; },
  });
  await card.ready;
  const error = card.document.querySelector(".katex-error");
  assert.ok(error);
  assert.match(error.getAttribute("title"), /ParseError/);
});

test("failed assets fall back, failed caches retry, and raw Markdown survives reinitialization", async (t) => {
  let offline = true;
  const card = setup(t, { Front: "**Recover**\n\nsecond line" }, {
    asset: () => ({ fail: offline }),
  });
  await card.ready;
  assert.equal(card.document.querySelector("#front").textContent, "**Recover**\n\nsecond line");
  assert.ok(card.document.querySelector("#front.markdown-plain"));
  assert.ok(card.warnings.some((message) => message.includes("plain text")));
  assert.equal(card.requests.length, 2);
  assert.equal(card.document.querySelectorAll("script[src]").length, 0);
  offline = false;
  await card.init(["front"]);
  assert.equal(card.document.querySelector("#front strong").textContent, "Recover");
  assert.equal(card.document.querySelector(".markdown-plain"), null);
  await card.init(["front"]);
  assert.equal(card.document.querySelector("#front strong").textContent, "Recover");
  assert.equal(card.requests.length, 3);
});

test("a script load event without a usable global triggers the CDN fallback", async (t) => {
  const card = setup(t, { Front: "**Fallback**" }, {
    asset: ({ url }) => url.startsWith("_") ? { body: "/* unusable local script */" } : {},
  });
  await card.ready;
  assert.equal(card.document.querySelector("strong").textContent, "Fallback");
  assert.equal(card.requests.length, 2);
  assert.ok(card.requests[1].url.startsWith("https://"));
});

test("stalled assets time out and keep readable Markdown instead of hanging", async (t) => {
  const card = setup(t, { Front: "offline\nsource" }, {
    fastTimeout: true,
    asset: () => ({ hang: true }),
  });
  await card.ready;
  assert.equal(card.requests.length, 2);
  assert.ok(card.document.querySelector(".markdown-plain"));
  assert.ok(card.warnings.length);
});

test("failed optional dependencies retry without caching a permanently incomplete renderer", async (t) => {
  let offline = true;
  const card = setup(t, { Front: "==marked== and $x$" }, {
    asset: ({ key }) => ({ fail: offline && key !== "_markdown-it.min.js" }),
  });
  await card.ready;
  assert.equal(card.document.querySelector("mark, .katex"), null);
  assert.ok(card.warnings.some((message) => message.includes("Asset failed")));
  offline = false;
  await card.init([{ id: "front", enableMath: true }]);
  assert.equal(card.document.querySelector("mark").textContent, "marked");
  assert.ok(card.document.querySelector(".katex"));
});

test("slow callbacks cannot render an old card into a replacement with the same ID", async (t) => {
  const gate = deferred();
  const card = setup(t, { Front: "**Old**" }, {
    asset: async ({ key }) => { if (key === "_markdown-it.min.js") await gate.promise; },
  });
  card.document.querySelector("#front").outerHTML = '<div id="front" class="markdown-field">**New**</div>';
  const ready = card.init(["front"]);
  gate.resolve();
  await Promise.all([card.ready, ready]);
  assert.equal(card.document.querySelector("#front strong").textContent, "New");
  assert.equal(card.document.querySelectorAll("#front strong").length, 1);
});

test("reinitialization does not nest table or code wrappers", async (t) => {
  const card = setup(t, { Front: "| A | B |\n|---|---|\n| 1 | 2 |\n\n```\na\nb\n```" });
  await card.ready;
  await card.init(["front"]);
  assert.equal(card.document.querySelectorAll(".table-scroll").length, 1);
  assert.equal(card.document.querySelectorAll(".code-block").length, 1);
  assert.equal(card.document.querySelector(".table-scroll").tabIndex, 0);
  assert.equal(card.document.querySelector(".code-block").tabIndex, 0);
});

test("the glossary's separator-first table renders from Anki HTML line breaks", async (t) => {
  const table = "<br><br>|---|---|<br>| input value | input weight |<br>| 2 | -1.3 |<br>| -1 | 0.6 |<br>| 3 | 0.4 |<br><br>";
  const card = setup(t, { Front: "weighted sum" }, {
    back: true,
    prepare: (window) => {
      window.document.querySelector("#back").innerHTML =
        "Relevant inputs:" + table + "The weighted sum is therefore:";
    },
  });
  await card.ready;
  const headers = [...card.document.querySelectorAll("#back th")].map((cell) => cell.textContent);
  const rows = [...card.document.querySelectorAll("#back tbody tr")].map(
    (row) => [...row.cells].map((cell) => cell.textContent),
  );
  assert.deepEqual(headers, ["input value", "input weight"]);
  assert.deepEqual(rows, [["2", "-1.3"], ["-1", "0.6"], ["3", "0.4"]]);
  assert.equal(card.document.querySelectorAll("#back .table-scroll").length, 1);
  assert.equal(card.document.querySelector("#back > p:last-child").textContent, "The weighted sum is therefore:");
  await card.init(["back"]);
  assert.equal(card.document.querySelectorAll("#back table").length, 1);
  assert.deepEqual(card.warnings, []);
});

test("separator-first tables retain alignment and inline formatting inside a blockquote", async (t) => {
  const card = setup(t, {
    Front: "> |:---|---:|\n> | **input** | weight \\| bias |\n> | `2` | -1.3 |",
  });
  await card.ready;
  assert.equal(card.document.querySelector("blockquote th strong").textContent, "input");
  assert.equal(card.document.querySelector("th:last-child").textContent, "weight | bias");
  assert.equal(card.document.querySelector("th:first-child").style.textAlign, "left");
  assert.equal(card.document.querySelector("th:last-child").style.textAlign, "right");
  assert.equal(card.document.querySelector("td code").textContent, "2");
});

test("table compatibility does not rewrite standard tables, code examples, or mismatched columns", async (t) => {
  const reversed = "|---|---|\n| input value | input weight |\n| 2 | -1.3 |";
  const card = setup(t, {
    Front: "| Normal | Header |\n|---|---|\n| a | b |\n\n" +
      "````\n" + reversed + "\n```\n````\n\n" +
      reversed.split("\n").map((line) => "    " + line).join("\n") +
      "\n\n`" + reversed + "`\n\n|---|---|\n| Only one column |\n| value |",
  });
  await card.ready;
  assert.equal(card.document.querySelectorAll("table").length, 1);
  assert.equal(card.document.querySelector("th").textContent, "Normal");
  const blocks = card.document.querySelectorAll("pre > code");
  assert.equal(blocks[0].textContent, reversed + "\n```\n");
  assert.equal(blocks[1].textContent, reversed + "\n");
  assert.ok(card.document.querySelector("#front").textContent.includes("| Only one column |"));
});

test("Mermaid uses the current theme, shares assets, and restores readable source on rejection", async (t) => {
  const themes = [];
  let reject = false;
  const card = setup(t, {
    Front: "```mermaid\ngraph TD; A-->B\n```",
    Back: "```mermaid\ngraph TD; C-->D\n```",
    Output: "```mermaid\ngraph TD; E-->F\n```",
  }, {
    back: true,
    prepare: (window) => window.document.body.classList.add("nightMode"),
    asset: ({ key, window }) => {
      if (key !== "_mermaid.min.js") return {};
      window.mermaid = {
        initialize: (options) => themes.push(options.theme),
        run: async ({ nodes }) => {
          if (reject) throw new Error("invalid diagram");
          nodes.forEach((node) => { node.innerHTML = "<svg></svg>"; });
        },
      };
      return { body: "" };
    },
  });
  await card.ready;
  assert.deepEqual(themes, ["dark"]);
  assert.equal(card.document.querySelectorAll(".mermaid svg").length, 2);
  assert.ok(card.document.querySelector("#output pre > code.language-mermaid"));
  assert.equal(card.requests.filter(({ key }) => key === "_mermaid.min.js").length, 1);
  assert.equal(new Set([...card.document.querySelectorAll(".mermaid")].map((node) => node.id)).size, 2);
  reject = true;
  card.document.body.classList.remove("nightMode");
  await card.init([{ id: "front", renderMermaid: true }]);
  assert.deepEqual(themes, ["dark", "default"]);
  assert.equal(card.document.querySelector("#front pre > code").textContent, "graph TD; A-->B\n");
  assert.ok(card.warnings.some((message) => message.includes("kept source code")));
});

test("the pinned Mermaid distribution exposes the classic script API and parses a diagram", async (t) => {
  const card = setup(t, { Front: "plain" });
  await card.ready;
  card.window.eval(fixtures["_mermaid.min.js"]);
  card.window.mermaid.initialize({ startOnLoad: false });
  assert.equal(typeof card.window.mermaid.run, "function");
  const result = await card.window.mermaid.parse("graph TD; A-->B");
  assert.ok(result);
});

test("all fields share styling hooks and night-mode classes switch the theme without duplicate IDs", async (t) => {
  const card = setup(t, {
    Front: "`front`",
    Back: "`back`",
    Code: "`code`",
    Output: "`output`",
  }, { back: true });
  await card.ready;
  assert.equal(card.document.querySelectorAll(".markdown-field p > code").length, 4);
  assert.equal(card.document.querySelectorAll(".label").length, 1);
  const ids = [...card.document.querySelectorAll("[id]")].map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length);
  const colors = () => {
    const style = card.window.getComputedStyle(card.document.body);
    return ["--card-bg", "--card-text", "--stripe"].map((name) => style.getPropertyValue(name));
  };
  const day = colors();
  for (const element of [card.document.body, card.document.documentElement]) {
    for (const className of ["nightMode", "night_mode"]) {
      element.classList.add(className);
      const night = colors();
      assert.ok(night.every((color, index) => color !== day[index]));
      element.classList.remove(className);
      assert.deepEqual(colors(), day);
    }
  }
});
