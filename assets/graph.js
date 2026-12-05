/* ============================================================
   graph.js — グラフのページ（graph.html）の動き
   ① 写本の木（tree）    data/graph.json の codices（HOME の文書一覧と同じ並び）
   ② 知識グラフ（kg）    同じく codices・works・relations・names（文書を円周に並べ、作品・人名などを内側に置く）
   ③ 係り受けの木（dep）  data/graph.json の docs から、選んだ文書の CoNLL-U（source/nhc_fulltext_split/conllu/）を読む
   ④ レンマのつながり（lex） data/lemma_graph.json（語義は data/lexicon.xml、品詞の名前は data/pos_labels.json）
   URL: ?view=tree|kg|dep|lex と、tree: sel=文書・layout=radial、kg: node=点、dep: doc=文書&s=文&w=語、lex: lemma=レンマ。
   表示言語（html[data-lang]）が変わったら（site.js の "nhc:lang"）いま開いている図を描き直す。色は CSS 変数（graph.html の .gp）。
   図の中の文字は textContent で入れる（データの文字列を HTML として解釈しない）。
   ============================================================ */
(function () {
"use strict";

const H = document.documentElement;
const $ = (q, r) => (r || document).querySelector(q);
const UL = () => { const l = H.getAttribute("data-lang"); return l === "en" || l === "fr" ? l : "ja"; };
const L3 = (ja, en, fr) => { const l = UL(); return l === "en" ? en : l === "fr" ? fr : ja; };
const T3 = a => L3(a[0], a[1], a[2]);
const tl = o => !o ? "" : (o[UL()] || o.en || o.ja || o.fr || "");
const fmt = n => Number(n || 0).toLocaleString(UL() === "fr" ? "fr-FR" : "en-US");
/* 照合用: 上線などの合成記号を外し、大文字・小文字をそろえる（lexicon.html・search.html の norm と同じ考え方） */
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ︠-︯⳯-⳱]/g, "").normalize("NFC").toLowerCase().trim();
const SVGNS = "http://www.w3.org/2000/svg";
const TEI = "http://www.tei-c.org/ns/1.0", XMLNS = "http://www.w3.org/XML/1998/namespace";

/* ---- DOM の部品（文字は必ず textContent で入れる） ---- */
function put(e, props, kids) {
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === "text") e.textContent = v;
    else if (k.slice(0, 2) === "on" && typeof v === "function") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k === "className" ? "class" : k, v === true ? "" : String(v));
  }
  (kids || []).flat(3).forEach(c => {
    if (c == null || c === false || c === "") return;
    e.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  });
  return e;
}
const h = (tag, props, ...kids) => put(document.createElement(tag), props, kids);
const sv = (tag, props, ...kids) => put(document.createElementNS(SVGNS, tag), props, kids);
const cop = (s, extra) => h("span", Object.assign({class: "cop", lang: "cop"}, extra || {}), s);
const clear = e => { while (e.firstChild) e.removeChild(e.firstChild); return e; };

/* ---- 三言語の文言 ---- */
const TX = {
  root: ["ナグ・ハマディ写本", "Nag Hammadi Codices", "Codices de Nag Hammadi"],
  root2: [["ナグ・ハマディ", "写本"], ["Nag Hammadi", "Codices"], ["Codices de", "Nag Hammadi"]],
  loading: ["読み込み中…", "Loading…", "Chargement…"],
  failed: ["データを読み込めませんでした。ページを読み込み直してください。", "The data could not be loaded. Please reload the page.", "Impossible de charger les données. Rechargez la page."],
  read: ["本文を読む", "Read the text", "Lire le texte"],
  inTree: ["写本の木で見る", "Show in the codex tree", "Voir dans l’arbre des codices"],
  inKG: ["知識グラフで見る", "Show in the knowledge graph", "Voir dans le graphe de connaissances"],
  inDep: ["係り受けの木で見る", "Show dependency trees", "Voir les arbres de dépendances"],
  inLex: ["このレンマのつながり", "Links of this lemma", "Liens de ce lemme"],
  searchEx: ["用例を検索", "Search for examples", "Chercher des exemples"],
  inLexicon: ["辞書で見る", "Open in the lexicon", "Voir dans le lexique"],
  morphemes: ["形態素", "Morphemes", "Morphèmes"],
  segments: ["セグメント", "Segments", "Segments"],
  status: ["状態", "Status", "État"],
  dialect: ["方言", "Dialect", "Dialecte"],
  codex: ["写本", "Codex", "Codex"],
  texts: ["文書", "Texts", "Textes"],
  sameWork: ["同じ作品", "Same work", "Même œuvre"],
  parallels: ["並行箇所", "Parallel passages", "Passages parallèles"],
  study: ["研究で論じられた関連", "Discussed in the literature", "Lien étudié dans la littérature"],
  names: ["人名・地名など", "Names", "Noms"],
  times: [" 回", "×", " fois"],
  none: ["ありません", "None", "Aucun"],
  parts: ["分けた部分", "Parts", "Parties"],
  close: ["閉じる", "Close", "Fermer"],
};
const STATUS = {avail: ["公開", "Online", "En ligne"], draft: ["暫定", "Draft", "Provisoire"], text: ["未注釈", "Text only", "Texte seul"], soon: ["準備中", "Soon", "À venir"]};
const STATUS_LONG = {
  avail: ["公開（人の手で注釈した版）", "Online (hand-annotated edition)", "En ligne (édition annotée à la main)"],
  draft: ["暫定版（自動注釈。人の目で確かめていない）", "Draft (automatic annotation, not checked by hand)", "Provisoire (annotation automatique, non vérifiée)"],
  text: ["未注釈（本文だけ）", "Text only (not annotated)", "Texte seul (non annoté)"],
  soon: ["準備中（本文はまだありません）", "Soon (no text yet)", "À venir (pas encore de texte)"],
};
const DIALECT = {sahidic: ["サヒド方言", "Sahidic", "sahidique"], lycopolitan: ["リコポリス方言", "Lycopolitan", "lycopolitain"]};
const codexName = id => L3("第 " + id + " 写本", "Codex " + id, "Codex " + id);
const shortSig = s => String(s || "").replace(/^NHC\s*/, "");
const times = n => UL() === "en" ? fmt(n) + "×" : fmt(n) + T3(TX.times);

/* 係り受けの関係（Universal Dependencies）の名前 */
const UD = {
  root: ["根（文の中心）", "root", "racine"], nsubj: ["主語", "nominal subject", "sujet nominal"],
  csubj: ["節の主語", "clausal subject", "sujet propositionnel"], obj: ["目的語", "object", "objet"],
  iobj: ["間接目的語", "indirect object", "objet indirect"], obl: ["斜格（前置詞句など）", "oblique nominal", "complément oblique"],
  "obl:unmarked": ["前置詞の無い斜格", "unmarked oblique", "oblique non marqué"],
  nmod: ["名詞の修飾（前置詞句など）", "nominal modifier", "modifieur nominal"],
  "nmod:unmarked": ["前置詞の無い名詞の修飾", "unmarked nominal modifier", "modifieur nominal non marqué"],
  "nmod:poss": ["所有", "possessive modifier", "modifieur possessif"], amod: ["形容詞の修飾", "adjectival modifier", "modifieur adjectival"],
  nummod: ["数詞の修飾", "numeric modifier", "modifieur numéral"], acl: ["連体節", "adnominal clause", "proposition adnominale"],
  "acl:relcl": ["関係節", "relative clause", "proposition relative"], appos: ["同格", "apposition", "apposition"],
  advmod: ["副詞の修飾", "adverbial modifier", "modifieur adverbial"], advcl: ["副詞節", "adverbial clause", "proposition adverbiale"],
  conj: ["並列", "conjunct", "conjoint"], cc: ["等位接続詞", "coordinating conjunction", "conjonction de coordination"],
  case: ["格の標識（前置詞）", "case marker", "marqueur de cas"], det: ["限定詞（冠詞など）", "determiner", "déterminant"],
  mark: ["節の標識", "marker", "marqueur"], aux: ["助動詞（活用の接頭辞など）", "auxiliary", "auxiliaire"],
  cop: ["繋辞", "copula", "copule"], xcomp: ["補文（主語を共有）", "open clausal complement", "complément propositionnel ouvert"],
  ccomp: ["補文", "clausal complement", "complément propositionnel"], parataxis: ["並置", "parataxis", "parataxe"],
  dislocated: ["遊離した要素", "dislocated element", "élément disloqué"], vocative: ["呼びかけ", "vocative", "vocatif"],
  discourse: ["談話の要素", "discourse element", "élément de discours"], expl: ["虚辞", "expletive", "explétif"],
  fixed: ["固定した言い回し", "fixed expression", "expression figée"], flat: ["平らなつながり（名前など）", "flat expression", "expression plate"],
  compound: ["複合", "compound", "composé"], goeswith: ["分かれた語の続き", "goes with", "va avec"],
  orphan: ["省略の残り", "orphan", "orphelin"], reparandum: ["言い直し", "reparandum", "reparandum"],
  dep: ["分類できない係り受け", "unspecified dependency", "dépendance non spécifiée"], punct: ["句読点", "punctuation", "ponctuation"],
};
const udName = r => UD[r] ? T3(UD[r]) : r;
/* レンマのつながりの関係の組（並びは図の区切りの順）。as は中央の語が係る側のときの言い方 */
const RCLS = [
  {id: "subj", rels: ["nsubj", "csubj"], name: ["主語", "Subjects", "Sujets"], as: ["主語として", "As subject", "Comme sujet"], on: true},
  {id: "obj", rels: ["obj", "iobj"], name: ["目的語", "Objects", "Objets"], as: ["目的語として", "As object", "Comme objet"], on: true},
  {id: "obl", rels: ["obl", "obl:unmarked"], name: ["前置詞句など", "Obliques", "Obliques"], as: ["前置詞句などとして", "As oblique", "Comme oblique"], on: true},
  {id: "mod", rels: ["nmod", "nmod:unmarked", "nmod:poss", "amod", "nummod", "acl", "acl:relcl", "flat", "compound"],
    name: ["修飾語", "Modifiers", "Modifieurs"], as: ["修飾語として", "As modifier", "Comme modifieur"], on: true},
  {id: "adv", rels: ["advmod"], name: ["副詞", "Adverbs", "Adverbes"], as: ["副詞として", "As adverb", "Comme adverbe"], on: true},
  {id: "conj", rels: ["conj", "appos"], name: ["並列・同格", "Conjuncts, appositions", "Conjoints, appositions"],
    as: ["並列・同格として", "As conjunct or apposition", "Comme conjoint ou apposition"], on: true},
  {id: "clause", rels: ["xcomp", "ccomp", "advcl", "parataxis", "dislocated", "vocative"], name: ["節どうし", "Clauses", "Propositions"],
    as: ["節として", "As clause", "Comme proposition"], on: false},
];
const RCLS_OF = new Map();
RCLS.forEach((c, i) => c.rels.forEach(r => RCLS_OF.set(r, i)));
/* CoNLL-U の品詞コード → サイトの品詞（scripts/coptic_nlp_tei.py の --style site と同じ。融合タグは X） */
const SITE_POS = {PPERS: "PPER", PPERO: "PPER", PPERI: "PPER", UNKNOWN: "X", NOUN: "N"};
const sitePos = x => !x || x === "_" ? "X" : x.indexOf("_") >= 0 ? "X" : (SITE_POS[x] || x);

/* ---- データ ---- */
const DATA = {graph: null, lemma: null, lex: null, pos: null, conllu: new Map()};
const once = {};
const getJSON = url => fetch(url).then(r => { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); });
const loadGraph = () => once.graph || (once.graph = getJSON("data/graph.json").then(j => (DATA.graph = j)));
const loadPos = () => once.pos || (once.pos = getJSON("data/pos_labels.json")
  .then(j => { const m = new Map(); (j.tags || []).forEach(t => m.set(t.tag, t)); return (DATA.pos = m); })
  .catch(() => (DATA.pos = new Map())));
const loadLex = () => once.lex || (once.lex = fetch("data/lexicon.xml").then(r => { if (!r.ok) throw new Error("lexicon"); return r.text(); })
  .then(parseLex).catch(() => (DATA.lex = new Map())));
const loadLemma = () => once.lemma || (once.lemma = getJSON("data/lemma_graph.json").then(prepLemma));
const posName = tag => { const t = DATA.pos && DATA.pos.get(tag); return t ? (t[UL()] || t.en || tag) : ""; };

/* 辞書: レンマ → 項目の列 [{id, pos, sense: {ja: [...], en: [...], fr: [...]}}] */
function parseLex(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const m = new Map();
  Array.from(doc.getElementsByTagNameNS(TEI, "entry")).forEach(e => {
    const orth = e.getElementsByTagNameNS(TEI, "orth")[0];
    if (!orth) return;
    const lemma = orth.textContent.trim();
    const pos = (e.getElementsByTagNameNS(TEI, "pos")[0] || {}).textContent || "";
    const ent = {id: e.getAttributeNS(XMLNS, "id") || "", pos: pos.trim(), sense: {ja: [], en: [], fr: []}};
    Array.from(e.getElementsByTagNameNS(TEI, "cit")).forEach(c => {
      const l = c.getAttributeNS(XMLNS, "lang"), q = c.getElementsByTagNameNS(TEI, "quote")[0];
      if (ent.sense[l] && q && q.textContent.trim()) ent.sense[l].push(q.textContent.trim());
    });
    const k = norm(lemma);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(ent);
  });
  return (DATA.lex = m);
}
/* 語義: 同じ品詞の項目を先に、無ければ語義のある最初の項目 */
function lexOf(lemma, pos) {
  const list = DATA.lex && DATA.lex.get(norm(lemma));
  if (!list || !list.length) return null;
  const has = e => e.sense.ja.length || e.sense.en.length || e.sense.fr.length;
  return list.find(e => e.pos === pos && has(e)) || list.find(has) || list.find(e => e.pos === pos) || list[0];
}
function glossOf(lemma, pos, all) {
  const e = lexOf(lemma, pos);
  if (!e) return "";
  const s = e.sense[UL()].length ? e.sense[UL()] : e.sense.en.length ? e.sense.en : e.sense.ja;
  return all ? s.join("; ") : (s[0] || "");
}

/* ---- 文字の幅（配置の計算用） ---- */
const MC = document.createElement("canvas").getContext("2d");
const FONT_UI = "Inter, 'Noto Sans JP', system-ui, sans-serif", FONT_COP = "'Noto Sans Coptic', serif";
/* 幅 maxW に収まるよう後ろを切って … を付ける */
function fitText(s, px, maxW) {
  s = String(s || "");
  if (tw(s, px) <= maxW) return s;
  let t = s;
  while (t.length > 1 && tw(t + "…", px) > maxW) t = t.slice(0, -1);
  return t.replace(/[\s,;:、・]+$/, "") + "…";
}
function tw(s, px, copt, weight) { MC.font = (weight || 400) + " " + px + "px " + (copt ? FONT_COP : FONT_UI); return MC.measureText(String(s)).width; }
let fontsP = null;
function fontsReady() {
  if (fontsP) return fontsP;
  const f = document.fonts;
  if (!f || !f.load) return (fontsP = Promise.resolve());
  const all = Promise.all([f.load("15px 'Noto Sans Coptic'", "ⲁⲃⲅⲇⲉⲛⲟⲩⲧⲉ"), f.load("13px Inter", "Aa1"), f.load("13px 'Noto Sans JP'", "写本の木")]).catch(() => {});
  return (fontsP = Promise.race([all, new Promise(r => setTimeout(r, 2500))]));
}

/* ---- ツールチップ（<html> の直下。body のフェードインの transform の影響を受けない） ---- */
const tip = h("div", {class: "gp-tip", role: "tooltip", id: "gpTip"});
H.appendChild(tip);
/* tipMute: この時刻まではふきだしを出さない（狭い画面で下のカードを開いた直後。図を描き直すと、押した所の新しい要素にマウスが乗ったことになるため） */
let tipMute = 0;
function tipShow(x, y, build) {
  if (performance.now() < tipMute) return;
  clear(tip);
  build(tip);
  tip.classList.add("on");
  const r = tip.getBoundingClientRect();
  let left = x + 14, top = y + 16;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > innerHeight - 8) top = y - r.height - 12;
  tip.style.left = Math.max(8, left) + "px";
  tip.style.top = Math.max(8, top) + "px";
}
function tipFor(el, build) { const r = el.getBoundingClientRect(); tipShow(r.left + r.width / 2, r.bottom - 8, build); }
function tipHide() { tip.classList.remove("on"); }
const tipLine = (strong, ...rest) => [h("b", null, strong), ...rest.filter(Boolean).flatMap(t => [h("br"), typeof t === "object" ? t : h("span", {class: "sub"}, t)])];

function msg(box, a) { clear(box); box.appendChild(h("div", {class: "gp-msg"}, T3(a))); }

/* ---- タブと URL ---- */
const VIEWS = ["tree", "kg", "dep", "lex"];
const Q0 = new URLSearchParams(location.search);
let VIEW = VIEWS.indexOf(Q0.get("view")) >= 0 ? Q0.get("view") : "tree";
const dirty = {tree: true, kg: true, dep: true, lex: true};

function writeUrl() {
  const p = new URLSearchParams();
  if (Q0.get("lang")) p.set("lang", Q0.get("lang"));
  p.set("view", VIEW);
  if (VIEW === "tree") { if (TREE.layout === "r") p.set("layout", "radial"); if (TREE.sel && TREE.sel !== "root") p.set("sel", TREE.sel); }
  if (VIEW === "kg" && KG.sel) p.set("node", KG.sel);
  if (VIEW === "dep" && DEP.doc) { p.set("doc", DEP.doc.key); if (DEP.sent) p.set("s", DEP.sent.n); if (DEP.sel) p.set("w", DEP.sel); }
  if (VIEW === "lex" && LX.center != null && LX.data) p.set("lemma", LX.data.lemmas[LX.center].lemma);
  history.replaceState(null, "", location.pathname + "?" + p.toString() + location.hash);
}
function setView(v, opt) {
  if (VIEWS.indexOf(v) < 0) v = "tree";
  VIEW = v;
  VIEWS.forEach(x => {
    const t = $("#tab-" + x), p = $("#view-" + x), on = x === v;
    t.setAttribute("aria-selected", on ? "true" : "false");
    t.tabIndex = on ? 0 : -1;
    p.hidden = !on;
  });
  tipHide();
  ({tree: showTree, kg: showKG, dep: showDep, lex: showLex})[v](opt || {});
  writeUrl();
}
function initTabs() {
  const tabs = VIEWS.map(x => $("#tab-" + x));
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => setView(VIEWS[i]));
    t.addEventListener("keydown", e => {
      let j = null;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i + tabs.length - 1) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j == null) return;
      e.preventDefault();
      setView(VIEWS[j]);
      tabs[j].focus();
    });
  });
}
/* ほかの図へ移る（例: 知識グラフの文書から係り受けの木へ） */
function go(view, opt) { setView(view, opt); const t = $("#tab-" + view); if (t) t.scrollIntoView({block: "nearest"}); }

/* 横の欄の部品 */
function linkBtn(label, fn, extra) { return h("button", Object.assign({type: "button", class: "gp-link", onclick: fn}, extra || {}), label); }
function links(...items) { return h("div", {class: "gp-links"}, items.filter(Boolean)); }
const A = (href, label, ext) => h("a", Object.assign({href}, ext ? {target: "_blank", rel: "noopener"} : {}), label);
const searchHref = lemma => "search.html?q=" + encodeURIComponent(lemma) + "&f=l&scope=all";
const lexiconHref = id => "lexicon.html#" + encodeURIComponent(id);
function dl(rows) { return h("dl", null, rows.filter(r => r && r[1] !== "" && r[1] != null).map(r => [h("dt", null, r[0]), h("dd", null, r[1])])); }
/* 横の欄が図の下に回る幅（graph.html の 1,100px 未満）では、選んだものの情報を画面の下のカードに出す（.gp-side.sheet）。
   × か Esc で閉じると選択も外れる（close(back): back なら、閉じたあと選んでいた点にフォーカスを戻す）。
   選んだ点がカードの陰に入るときは、ページを送って見えるようにする */
const NARROW = window.matchMedia ? matchMedia("(max-width: 1099.98px)") : {matches: false};
function sheet(side, on, close) {
  side.classList.toggle("sheet", !!on);
  if (on && NARROW.matches) { tipHide(); tipMute = performance.now() + 500; }   // 押した語のふきだしは、同じことを書いたカードと重なるので消す
  side.gpClose = on ? close : null;
  if (on) side.prepend(h("button", {type: "button", class: "gp-x", title: T3(TX.close), "aria-label": T3(TX.close), onclick: e => close(e.detail === 0)}, "×"));
}
function keepAbove(el) {
  if (!el || !NARROW.matches) return;
  requestAnimationFrame(() => {
    const view = el.isConnected && el.closest(".gp-view"), side = view && view.querySelector(".gp-side.sheet");
    if (!side) return;
    const top = side.getBoundingClientRect().top, r = el.getBoundingClientRect(), bar = $("#sitebar"), nav = bar ? bar.getBoundingClientRect().bottom : 0;
    if (r.bottom > top - 12) window.scrollBy(0, Math.max(0, Math.min(r.bottom - top + 24, r.top - nav - 12)));
    else if (r.top < nav + 8) window.scrollBy(0, r.top - nav - 16);
  });
}

/* graph.json から引く表 */
const G = {};
function indexGraph() {
  const g = DATA.graph;
  G.tract = new Map(); G.codexOf = new Map(); G.workOf = new Map(); G.namesOf = new Map(); G.rels = new Map(); G.doc = new Map(); G.docsOf = new Map();
  G.maxTok = 1;
  g.codices.forEach(c => c.tractates.forEach(t => {
    G.tract.set(t.key, t); G.codexOf.set(t.key, c);
    G.maxTok = Math.max(G.maxTok, t.tokens || 0);
    (t.parts || []).forEach(p => { G.maxTok = Math.max(G.maxTok, p.tokens || 0); });
  }));
  g.works.forEach(w => w.members.forEach(k => G.workOf.set(k, w)));
  g.names.forEach(n => Object.keys(n.docs).forEach(k => {
    if (!G.namesOf.has(k)) G.namesOf.set(k, []);
    G.namesOf.get(k).push([n, n.docs[k]]);
  }));
  G.namesOf.forEach(list => list.sort((a, b) => b[1] - a[1]));
  g.relations.forEach(r => [r.a, r.b].forEach(k => { if (!G.rels.has(k)) G.rels.set(k, []); G.rels.get(k).push(r); }));
  g.docs.forEach(d => { G.doc.set(d.key, d); if (d.tree) { if (!G.docsOf.has(d.tree)) G.docsOf.set(d.tree, []); G.docsOf.get(d.tree).push(d); } });
}
const tractLabel = t => shortSig(t.siglum) + " " + tl(t.title);
/* 文書（写本の木・知識グラフ共通）の詳しい情報 */
function tractInfo(t, from) {
  const c = G.codexOf.get(t.key), out = [];
  out.push(h("h3", null, shortSig(t.siglum) + "　" + tl(t.title)));
  const others = ["ja", "en", "fr"].filter(l => l !== UL() && t.title[l] && t.title[l] !== tl(t.title)).map(l => t.title[l]);
  if (others.length) out.push(h("p", {class: "sub"}, others.join(" / ")));
  out.push(dl([
    [T3(TX.status), T3(STATUS_LONG[t.status] || STATUS.draft)],
    [T3(TX.codex), c ? codexName(c.id) : ""],
    [T3(TX.dialect), t.dialect && DIALECT[t.dialect] ? T3(DIALECT[t.dialect]) : ""],
    [T3(TX.morphemes), t.tokens ? fmt(t.tokens) : ""],
    [T3(TX.segments), t.segments ? fmt(t.segments) : ""],
  ]));
  const depDocs = G.docsOf.get(t.key) || [];
  out.push(links(
    t.href ? A(t.href, T3(TX.read)) : null,
    from !== "tree" ? linkBtn(T3(TX.inTree), () => { TREE.sel = t.key; go("tree", {sel: t.key}); }) : null,
    from !== "kg" ? linkBtn(T3(TX.inKG), () => go("kg", {node: t.key})) : null,
    depDocs.length ? linkBtn(T3(TX.inDep), () => go("dep", {doc: depDocs[0].key, s: 1})) : null));
  if (t.parts && t.parts.length) {
    out.push(h("h4", null, T3(TX.parts)));
    out.push(h("ul", null, t.parts.map(p => h("li", null, A(p.href, shortSig(p.siglum) + " " + tl(p.title)), " ", h("span", {class: "sub"}, fmt(p.tokens) + " " + T3(TX.morphemes).toLowerCase())))));
  }
  const w = G.workOf.get(t.key);
  if (w) {
    out.push(h("h4", null, T3(TX.sameWork) + " — " + tl(w.title)));
    out.push(h("ul", null, w.members.filter(k => k !== t.key).map(k => h("li", null,
      linkBtn(tractLabel(G.tract.get(k)), () => from === "kg" ? kgSelect(k, true) : treeSelect(k, true))))));
  }
  const rels = (G.rels.get(t.key) || []).map(r => [r, G.tract.get(r.a === t.key ? r.b : r.a)]).filter(x => x[1]);
  const pick = o => () => from === "kg" ? kgSelect(o.key, true) : treeSelect(o.key, true);
  const par = rels.filter(x => x[0].type === "parallel"), st = rels.filter(x => x[0].type === "study");
  if (par.length) {
    out.push(h("h4", null, T3(TX.parallels)));
    out.push(h("ul", {class: "gp-rel"}, par.map(([r, o]) => h("li", null, linkBtn(tractLabel(o), pick(o)),
      h("span", {class: "n"}, L3(fmt(r.links) + " 組", fmt(r.links) + " pairs", fmt(r.links) + " paires"))))));
    out.push(h("p", {class: "sub"}, L3("自動照合による箇所の対応（data/parallels.xml）", "Automatically aligned passages (data/parallels.xml)", "Passages alignés automatiquement (data/parallels.xml)")));
  }
  if (st.length) {
    out.push(h("h4", null, T3(TX.study)));
    st.forEach(([r, o]) => {
      out.push(h("p", null, linkBtn(tractLabel(o), pick(o))));
      out.push(h("p", {class: "sub"}, r.note[UL()] || r.note.en || r.note.ja || ""));
    });
  }
  const nm = G.namesOf.get(t.key) || [];
  out.push(h("h4", null, T3(TX.names)));
  if (!nm.length) out.push(h("p", {class: "gp-empty"}, T3(TX.none)));
  else out.push(h("p", null, nm.slice(0, 14).map(([n, c], i) => [i ? "、" : "",
    linkBtn(nameLabel(n), () => go("kg", {node: "n:" + n.lemma})), h("span", {class: "sub"}, " " + c)]),
    nm.length > 14 ? h("span", {class: "sub"}, L3(" ほか " + (nm.length - 14), " and " + (nm.length - 14) + " more", " et " + (nm.length - 14) + " autres")) : null));
  return out;
}
const nameLabel = n => tl(n.label) || n.lemma;

/* ============================================================
   ① 写本の木
   ============================================================ */
const TREE = {root: null, nodes: new Map(), closed: new Set(), layout: "h", sel: null, focus: "root", wired: false};
function treeModel() {
  const root = {id: "root", kind: "root", depth: 0, children: [], parent: null};
  TREE.nodes.set("root", root);
  DATA.graph.codices.forEach(c => {
    const cn = {id: "c-" + c.id, kind: "codex", depth: 1, codex: c, parent: root, children: []};
    root.children.push(cn); TREE.nodes.set(cn.id, cn);
    c.tractates.forEach(t => {
      const tn = {id: t.key, kind: "tract", depth: 2, t, parent: cn, children: []};
      cn.children.push(tn); TREE.nodes.set(tn.id, tn);
      (t.parts || []).forEach(p => {
        const pn = {id: p.key, kind: "part", depth: 3, t: p, parent: tn, children: []};
        tn.children.push(pn); TREE.nodes.set(pn.id, pn);
      });
    });
  });
  TREE.root = root;
}
const isOpen = n => n.children.length && !TREE.closed.has(n.id);
function treeVisible() { const out = []; (function walk(n) { out.push(n); if (isOpen(n)) n.children.forEach(walk); })(TREE.root); return out; }
const tractR = tok => tok ? Math.max(2.5, 11 * Math.sqrt(tok / G.maxTok)) : 4;
function nodeLabel(n) {
  if (n.kind === "root") return T3(TX.root);
  if (n.kind === "codex") return codexName(n.codex.id);
  return shortSig(n.t.siglum) + " " + tl(n.t.title);
}
function badge(n) { return n.kind === "tract" && n.t.status !== "draft" && STATUS[n.t.status] ? T3(STATUS[n.t.status]) : ""; }

function showTree(opt) {
  const box = $("#treeBox");
  if (opt.sel && TREE.nodes.size) TREE.sel = opt.sel;
  if (!DATA.graph) { msg(box, TX.loading); return; }
  if (!TREE.root) { treeModel(); TREE.layout = Q0.get("layout") === "radial" ? "r" : "h"; TREE.sel = TREE.sel || Q0.get("sel") || null; }
  if (TREE.sel && !TREE.nodes.has(TREE.sel)) TREE.sel = null;
  if (TREE.sel) { let p = TREE.nodes.get(TREE.sel).parent; while (p) { TREE.closed.delete(p.id); p = p.parent; } TREE.focus = TREE.sel; }
  wireTree();
  fontsReady().then(() => { renderTree(); treeSide(); treeTable(); treeLegend(); dirty.tree = false; });
}
function wireTree() {
  if (TREE.wired) return;
  TREE.wired = true;
  const setLayout = l => { TREE.layout = l; $("#treeH").setAttribute("aria-pressed", l === "h"); $("#treeR").setAttribute("aria-pressed", l === "r"); renderTree(); writeUrl(); };
  $("#treeH").addEventListener("click", () => setLayout("h"));
  $("#treeR").addEventListener("click", () => setLayout("r"));
  $("#treeOpen").addEventListener("click", () => { TREE.closed.clear(); renderTree(); });
  $("#treeClose").addEventListener("click", () => {
    TREE.root.children.forEach(c => TREE.closed.add(c.id));
    if (TREE.focus && TREE.nodes.get(TREE.focus).depth > 1) TREE.focus = TREE.nodes.get(TREE.focus).depth === 2 ? TREE.nodes.get(TREE.focus).parent.id : TREE.nodes.get(TREE.focus).parent.parent.id;
    renderTree();
  });
  $("#treeH").setAttribute("aria-pressed", TREE.layout === "h");
  $("#treeR").setAttribute("aria-pressed", TREE.layout === "r");
}

function renderTree() {
  const box = $("#treeBox");
  clear(box);
  const vis = treeVisible();
  const radial = TREE.layout === "r";
  /* 狭い画面（スマートフォンなど）では、横に広げる代わりに字下げの木にする（1 行に 1 項目。題名は枠に収まるよう末尾を省く） */
  const avail = box.clientWidth - 2, indent = !radial && avail < 560, IND = 20, PAD0 = indent ? 12 : 22;
  const lab = new Map(vis.map(n => [n.id, nodeLabel(n)]));
  const root2 = T3(TX.root2);   // 横に広げるときの根の名前（2 行に分けて幅を節約する）
  const bdgW = n => badge(n) ? tw("  " + badge(n), 10.5) + 8 : 0;
  const titleOf = n => !indent ? tl(n.t.title)
    : fitText(tl(n.t.title), 13, Math.max(60, avail - PAD0 - (PAD0 + 10 + n.depth * IND) - 14 - tw(shortSig(n.t.siglum) + " ", 12) - bdgW(n)));
  const labW = n => n.kind === "root" ? (radial || indent ? tw(lab.get(n.id), 14, false, 600) : Math.max(...root2.map(x => tw(x, 14, false, 600))))
    : n.kind === "codex" ? tw(lab.get(n.id), 13, false, 500)
    : tw(shortSig(n.t.siglum) + " ", 12) + tw(titleOf(n), 13) + bdgW(n);
  let W, Hh, vb;
  if (indent) {
    const ROW = 28, PAD = PAD0;
    let row = 0;
    (function walk(n) { n.y = PAD + (row++) * ROW + ROW / 2; n.x = PAD + 10 + n.depth * IND; if (isOpen(n)) n.children.forEach(walk); })(TREE.root);
    W = Math.max(...vis.map(n => n.x + 14 + labW(n))) + PAD;
    Hh = PAD * 2 + row * ROW;
    vb = [0, 0, W, Hh];
  } else if (!radial) {
    const ROW = 26, PAD = 22;
    let row = 0;
    (function walk(n) {
      const kids = isOpen(n) ? n.children : [];
      if (!kids.length) n.y = PAD + (row++) * ROW + ROW / 2;
      else { kids.forEach(walk); n.y = (kids[0].y + kids[kids.length - 1].y) / 2; }
    })(TREE.root);
    const codexW = Math.max(...vis.filter(n => n.kind === "codex").map(labW), 40);
    const tractW = Math.max(0, ...vis.filter(n => n.kind === "tract").map(labW));
    const partW = Math.max(0, ...vis.filter(n => n.kind === "part").map(labW));
    const x0 = PAD + labW(TREE.root) + 16, x1 = x0 + 40 + codexW, x2 = x1 + 56, x3 = x2 + 30 + tractW + 36;
    vis.forEach(n => { n.x = [x0, x1, x2, x3][n.depth]; });
    W = (partW ? x3 + 18 + partW : x2 + 18 + tractW) + PAD;
    Hh = PAD * 2 + row * ROW;
    vb = [0, 0, W, Hh];
  } else {
    const leaves = vis.filter(n => !isOpen(n));
    const step = 2 * Math.PI / Math.max(leaves.length, 1);
    let i = 0;
    (function walk(n) {
      const kids = isOpen(n) ? n.children : [];
      if (!kids.length) n.a = -Math.PI / 2 + (i++ + 0.5) * step;
      else { kids.forEach(walk); n.a = (kids[0].a + kids[kids.length - 1].a) / 2; }
    })(TREE.root);
    const R = [0, 110, 230, 300];   // 円に並べるときは、文書を略号だけで示す（題名は指したとき・横の欄に出す）
    const outer = Math.max(...vis.filter(n => n.depth >= 2).map(n => R[n.depth] + 22 + tw(shortSig(n.t.siglum), 12)), 280);
    vis.forEach(n => { const r = R[n.depth]; n.r = r; n.x = r * Math.cos(n.a); n.y = r * Math.sin(n.a); });
    const S = outer + 20;
    W = Hh = 2 * S;
    vb = [-S, -S, 2 * S, 2 * S];
  }
  const svg = sv("svg", {viewBox: vb.join(" "), role: "tree", "aria-label": T3(["ナグ・ハマディ写本の写本と文書の木", "Tree of the Nag Hammadi codices and their texts", "Arbre des codices de Nag Hammadi et de leurs textes"])});
  if (radial) svg.setAttribute("style", "width:100%; height:auto; min-width:560px; max-width:820px; margin:0 auto");
  else {   // 枠より少しだけ広いときは、少し縮めて横のスクロールを無くす（85% まで）
    const k = W > avail && W * 0.85 <= avail ? avail / W : 1;
    svg.setAttribute("width", (W * k).toFixed(0)); svg.setAttribute("height", (Hh * k).toFixed(0));
  }
  const gl = sv("g", {"aria-hidden": "true"}), gn = sv("g");
  svg.append(gl, gn);
  const P = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
  vis.forEach(n => {
    if (!n.parent) return;
    const p = n.parent;
    let d;
    if (indent) d = `M${p.x},${p.y}V${n.y - 6}Q${p.x},${n.y} ${p.x + 6},${n.y}H${n.x}`;   // 字下げ: 親から下りて右へ
    else if (!radial) {   // 部分への線は、親の文書名の終わりから出す（題名の上を線が通らないように）
      const sx = n.depth === 3 ? p.x + 14 + labW(p) + 6 : p.x, mx = (sx + n.x) / 2;
      d = `M${sx},${p.y}C${mx},${p.y} ${mx},${n.y} ${n.x},${n.y}`;
    }
    else { const rm = (p.r + n.r) / 2, a = P(p.a, rm), b = P(n.a, rm); d = `M${p.x},${p.y}C${a[0]},${a[1]} ${b[0]},${b[1]} ${n.x},${n.y}`; }
    gl.appendChild(sv("path", {class: "lnk", d, "data-to": n.id}));
  });
  const sizes = new Map(), posIn = new Map();
  vis.forEach(n => { if (n.parent) { const sib = n.parent.children; sizes.set(n.id, sib.length); posIn.set(n.id, sib.indexOf(n) + 1); } });
  vis.forEach(n => {
    const g = sv("g", {class: "node" + (n.id === TREE.sel ? " sel" : ""), "data-id": n.id, role: "treeitem", tabindex: n.id === TREE.focus ? 0 : -1,
      "aria-level": n.depth + 1, "aria-label": treeAria(n), "aria-selected": n.id === TREE.sel ? "true" : "false",
      transform: `translate(${n.x},${n.y})`});
    if (n.parent) { g.setAttribute("aria-setsize", sizes.get(n.id)); g.setAttribute("aria-posinset", posIn.get(n.id)); }
    if (n.children.length) g.setAttribute("aria-expanded", isOpen(n) ? "true" : "false");
    let r = 6;
    if (n.kind === "root") { r = 8; g.append(sv("circle", {r, class: "k-root"})); }
    else if (n.kind === "codex") { r = 7; g.append(sv("rect", {x: -6, y: -6, width: 12, height: 12, rx: 2, class: "k-codex"})); }
    else if (n.kind === "tract") {
      r = tractR(n.t.tokens);
      g.append(sv("circle", {r, class: "k-tract" + (n.t.status === "soon" ? " soon" : "")}));
      if (n.t.status === "avail") g.append(sv("circle", {r: r + 3, fill: "none", stroke: "var(--gold)", "stroke-width": 1.5}));
    } else { r = tractR(n.t.tokens); g.append(sv("circle", {r, class: "k-part"})); }
    g.append(sv("circle", {r: r + 4, class: "ring"}));
    // 文字
    const t = sv("text", {class: "halo", dy: "0.35em"});
    if (indent && (n.kind === "root" || n.kind === "codex")) {
      t.textContent = nodeLabel(n);
      t.setAttribute("style", n.kind === "root" ? "font-size:14px; font-weight:600" : "font-size:13px; font-weight:500");
      t.setAttribute("x", r + 8);
    } else if (n.kind === "root" && !radial) {
      t.setAttribute("style", "font-size:14px; font-weight:600");
      t.setAttribute("text-anchor", "end");
      t.removeAttribute("dy");
      root2.forEach((x, i) => t.append(sv("tspan", {x: -(r + 8), dy: i ? "1.25em" : "-0.28em"}, x)));
    } else if (n.kind === "root" || n.kind === "codex") {
      t.textContent = radial && n.kind === "codex" ? n.codex.id : nodeLabel(n);   // 円では写本をローマ数字だけで示す（名前は指したとき・横の欄に出す）
      t.setAttribute("style", n.kind === "root" ? "font-size:14px; font-weight:600" : "font-size:13px; font-weight:500");
      if (!radial) { t.setAttribute("x", -(r + 8)); t.setAttribute("text-anchor", "end"); }
      else if (n.kind === "root") { t.setAttribute("y", r + 16); t.setAttribute("text-anchor", "middle"); }
      else {
        const c = Math.cos(n.a), s = Math.sin(n.a);
        t.setAttribute("x", c * 16); t.setAttribute("y", s * 16);
        t.setAttribute("text-anchor", c > 0.35 ? "start" : c < -0.35 ? "end" : "middle");
      }
    } else {
      if (radial) t.append(sv("tspan", {style: "font-size:12px"}, shortSig(n.t.siglum)));
      else {
        t.append(sv("tspan", {class: "faint", style: "font-size:12px"}, shortSig(n.t.siglum)));
        t.append(sv("tspan", {style: "font-size:13px"}, " " + titleOf(n)));
        if (badge(n)) t.append(sv("tspan", {class: "faint", style: "font-size:10.5px", dx: 6}, "· " + badge(n)));
      }
      if (!radial) { t.setAttribute("x", 14); }
      else {
        const deg = n.a * 180 / Math.PI, flip = Math.cos(n.a) < 0;
        t.setAttribute("transform", `rotate(${deg})` + (flip ? " rotate(180)" : ""));
        t.setAttribute("x", flip ? -(r + 8) : r + 8);
        t.setAttribute("text-anchor", flip ? "end" : "start");
      }
    }
    g.append(t);
    if (indent) g.insertBefore(sv("rect", {class: "hit", x: -14, y: -13, width: labW(n) + 36, height: 26}), g.firstChild);
    else if (!radial && n.depth >= 2) {   // 押せる範囲を文字まで広げる（行の高さ）
      const lw = tw(shortSig(n.t.siglum) + " " + tl(n.t.title), 13) + 24;
      g.insertBefore(sv("rect", {class: "hit", x: -14, y: -12, width: lw + 14, height: 24}), g.firstChild);
    } else g.insertBefore(sv("circle", {class: "hit", r: Math.max(12, r + 6)}), g.firstChild);
    gn.append(g);
  });
  box.append(svg);
  svg.addEventListener("click", e => { const g = e.target.closest(".node"); if (g) treeActivate(g.getAttribute("data-id"), true); });
  svg.addEventListener("keydown", treeKey);
  svg.addEventListener("mouseover", e => { const g = e.target.closest(".node"); if (g) treeHover(g.getAttribute("data-id"), e); });
  svg.addEventListener("mousemove", e => { if (tip.classList.contains("on")) tipShow(e.clientX, e.clientY, b => treeTip(TREE.nodes.get(TREE.hover), b)); });
  svg.addEventListener("mouseleave", () => { treeHover(null); });
  svg.addEventListener("focusin", e => { const g = e.target.closest(".node"); if (g) { treeHover(g.getAttribute("data-id")); if (g.matches(":focus-visible")) tipFor(g, b => treeTip(TREE.nodes.get(g.getAttribute("data-id")), b)); } });   // ふきだしはキーボードで移ったときだけ（押したときは横の欄か下のカードに出る）
  svg.addEventListener("focusout", () => { treeHover(null); });
  if (TREE.sel) treeHi(TREE.sel, "sel");
}
function treeAria(n) {
  if (n.kind === "root") return T3(TX.root);
  if (n.kind === "codex") { const nt = n.codex.tractates.filter(t => t.counted !== false).length; return codexName(n.codex.id) + "、" + L3(nt + " 文書", nt + " texts", nt + " textes"); }
  return shortSig(n.t.siglum) + " " + tl(n.t.title) + (n.t.tokens ? "、" + fmt(n.t.tokens) + " " + T3(TX.morphemes) : "") + "、" + T3(STATUS[n.t.status] || STATUS.draft);
}
function treeTip(n, b) {
  if (!n) return;
  if (n.kind === "root") {
    const g = DATA.graph, nt = g.codices.reduce((s, c) => s + c.tractates.filter(t => t.counted !== false).length, 0);
    b.append(...tipLine(T3(TX.root), L3(`${g.codices.length} 写本・${nt} 文書`, `${g.codices.length} codices, ${nt} texts`, `${g.codices.length} codices, ${nt} textes`)));
  } else if (n.kind === "codex") {
    const tok = n.codex.tractates.reduce((s, t) => s + (t.tokens || 0), 0), nt = n.codex.tractates.filter(t => t.counted !== false).length;
    b.append(...tipLine(codexName(n.codex.id), L3(`${nt} 文書・${fmt(tok)} 形態素`, `${nt} texts, ${fmt(tok)} morphemes`, `${nt} textes, ${fmt(tok)} morphèmes`)));
  } else {
    b.append(...tipLine(fmt(n.t.tokens || 0) + " " + T3(TX.morphemes).toLowerCase(), shortSig(n.t.siglum) + " " + tl(n.t.title),
      n.t.status ? T3(STATUS_LONG[n.t.status]) : "", n.t.dialect && DIALECT[n.t.dialect] ? T3(DIALECT[n.t.dialect]) : ""));
  }
}
/* 根から選んだ点までの道を強める（cls: hl＝指した点、sel＝選んだ点） */
function treeHi(id, cls) {
  const svg = $("#treeBox svg");
  if (!svg) return;
  svg.querySelectorAll(".lnk.hl").forEach(e => e.classList.remove("hl"));
  [TREE.sel, id].forEach(x => {
    let n = x && TREE.nodes.get(x);
    while (n && n.parent) { const p = svg.querySelector(`.lnk[data-to="${CSS.escape(n.id)}"]`); if (p) p.classList.add("hl"); n = n.parent; }
  });
}
function treeHover(id, e) {
  TREE.hover = id;
  treeHi(id);
  if (!id) { tipHide(); return; }
  if (e) tipShow(e.clientX, e.clientY, b => treeTip(TREE.nodes.get(id), b));
}
function treeActivate(id, toggle) {
  const n = TREE.nodes.get(id);
  if (!n) return;
  TREE.focus = id;
  if (toggle && n.children.length && n.kind !== "root") {
    if (TREE.closed.has(id)) TREE.closed.delete(id); else TREE.closed.add(id);
  }
  TREE.sel = id;
  renderTree();
  treeSide();
  writeUrl();
  const g = $(`#treeBox .node[data-id="${CSS.escape(id)}"]`);
  if (g) { g.focus({preventScroll: true}); keepAbove(g); }
}
function treeSelect(id, scroll) {
  const n = TREE.nodes.get(id);
  if (!n) return;
  let p = n.parent;
  while (p) { TREE.closed.delete(p.id); p = p.parent; }
  TREE.sel = id; TREE.focus = id;
  renderTree(); treeSide(); writeUrl();
  const g = $(`#treeBox .node[data-id="${CSS.escape(id)}"]`);
  if (g) { if (scroll) g.scrollIntoView({block: "nearest", inline: "nearest"}); g.focus({preventScroll: true}); keepAbove(g); }
}
/* 画面の下のカードを閉じる: 選択を外して、横の欄を全体のまとめに戻す */
function treeClose(back) {
  const id = TREE.sel;
  TREE.sel = null;
  renderTree(); treeSide(); writeUrl();
  const g = back && id && $(`#treeBox .node[data-id="${CSS.escape(id)}"]`);
  if (g) g.focus({preventScroll: true});
}
function treeKey(e) {
  const vis = treeVisible(), i = vis.findIndex(n => n.id === TREE.focus), n = vis[i];
  if (!n) return;
  let to = null;
  switch (e.key) {
    case "ArrowDown": to = vis[Math.min(i + 1, vis.length - 1)]; break;
    case "ArrowUp": to = vis[Math.max(i - 1, 0)]; break;
    case "Home": to = vis[0]; break;
    case "End": to = vis[vis.length - 1]; break;
    case "ArrowRight":
      if (n.children.length && !isOpen(n)) { TREE.closed.delete(n.id); renderTree(); refocus(n.id); e.preventDefault(); return; }
      if (isOpen(n)) to = n.children[0];
      break;
    case "ArrowLeft":
      if (isOpen(n) && n.kind !== "root") { TREE.closed.add(n.id); renderTree(); refocus(n.id); e.preventDefault(); return; }
      if (n.parent) to = n.parent;
      break;
    case "Enter": case " ":
      e.preventDefault(); treeActivate(n.id, n.kind === "codex" || n.kind === "tract" && n.children.length); return;
    default: return;
  }
  e.preventDefault();
  if (to) refocus(to.id);
  function refocus(id) {
    TREE.focus = id;
    const svg = $("#treeBox svg");
    svg.querySelectorAll(".node").forEach(g => { g.tabIndex = g.getAttribute("data-id") === id ? 0 : -1; });
    const g = svg.querySelector(`.node[data-id="${CSS.escape(id)}"]`);
    if (g) { g.focus({preventScroll: true}); g.scrollIntoView({block: "nearest", inline: "nearest"}); }
  }
}
function treeSide() {
  const side = clear($("#treeSide"));
  const n = TREE.nodes.get(TREE.sel || "root") || TREE.root;
  treeSideFill(side, n);
  // 狭い画面のカードにするのは文書と分けた部分だけ（写本は押すと開閉するので、カードを出すと邪魔になる。写本の中身は木に見えている）
  sheet(side, n.kind === "tract" || n.kind === "part", treeClose);
}
function treeSideFill(side, n) {
  if (n.kind === "root") {
    const g = DATA.graph;
    const all = g.codices.flatMap(c => c.tractates), counted = all.filter(t => t.counted !== false);
    const by = s => counted.filter(t => t.status === s).length;
    side.append(h("h3", null, T3(TX.root)),
      h("p", null, L3(`${g.codices.length} の写本に ${counted.length} の文書（HOME の数え方）。`, `${g.codices.length} codices containing ${counted.length} texts (counted as on the Home page).`, `${g.codices.length} codices, ${counted.length} textes (décompte de l’accueil).`)),
      dl([[T3(STATUS.avail), fmt(by("avail"))], [T3(STATUS.draft), fmt(by("draft"))], [T3(STATUS.text), by("text") ? fmt(by("text")) : ""], [T3(STATUS.soon), fmt(by("soon"))],
        [T3(TX.morphemes), fmt(all.reduce((s, t) => s + (t.tokens || 0) + (t.parts || []).reduce((a, p) => a + (p.tokens || 0), 0), 0))]]),
      h("p", {class: "sub"}, L3("写本か文書を選ぶと、ここに詳しい情報が出ます。", "Choose a codex or a text to see its details here.", "Choisissez un codex ou un texte pour voir ses détails ici.")));
    return;
  }
  if (n.kind === "codex") {
    const c = n.codex, tok = c.tractates.reduce((s, t) => s + (t.tokens || 0), 0);
    side.append(h("h3", null, codexName(c.id)),
      dl([[T3(TX.texts), fmt(c.tractates.filter(t => t.counted !== false).length)], [T3(TX.morphemes), fmt(tok)]]),
      h("ul", null, c.tractates.map(t => h("li", null, linkBtn(tractLabel(t), () => treeSelect(t.key, true)),
        t.status !== "draft" ? h("span", {class: "sub"}, " · " + T3(STATUS[t.status])) : null))));
    return;
  }
  if (n.kind === "part") {
    const p = n.t;
    side.append(h("h3", null, shortSig(p.siglum) + "　" + tl(p.title)),
      dl([[T3(TX.morphemes), fmt(p.tokens)], [T3(TX.status), T3(STATUS_LONG.draft)]]),
      h("p", {class: "sub"}, L3("全文テキストでは独立した文書として入力されている、XI,2 の後の短い文です。", "A short piece after XI,2, entered as a separate document in the full text.", "Courte pièce après XI,2, saisie comme document distinct dans le texte intégral.")),
      links(A(p.href, T3(TX.read)), G.doc.has(p.key) ? linkBtn(T3(TX.inDep), () => go("dep", {doc: p.key, s: 1})) : null));
    return;
  }
  side.append(...tractInfo(n.t, "tree"));
}
function treeTable() {
  const w = clear($("#treeTable .gp-tw"));
  const tb = h("tbody");
  DATA.graph.codices.forEach(c => c.tractates.forEach((t, i) => {
    tb.append(h("tr", null, h("td", null, i ? "" : codexName(c.id)), h("td", null, shortSig(t.siglum)),
      h("td", null, t.href ? A(t.href, tl(t.title)) : tl(t.title), (t.parts || []).length ? h("ul", null, t.parts.map(p => h("li", null, A(p.href, shortSig(p.siglum) + " " + tl(p.title))))) : null),
      h("td", null, T3(STATUS[t.status] || STATUS.draft)), h("td", {class: "num"}, t.tokens ? fmt(t.tokens) : "—"),
      h("td", null, t.dialect && DIALECT[t.dialect] ? T3(DIALECT[t.dialect]) : "")));
  }));
  w.append(h("table", null, h("thead", null, h("tr", null, [T3(TX.codex), "", T3(TX.texts), T3(TX.status), T3(TX.morphemes), T3(TX.dialect)].map(x => h("th", null, x)))), tb));
}
function treeLegend() {
  const lg = clear($("#treeLegend"));
  const sw = (...kids) => sv("svg", {viewBox: "-11 -7 22 14", "aria-hidden": "true"}, ...kids);
  lg.append(
    h("span", null, sw(sv("rect", {x: -6, y: -6, width: 12, height: 12, rx: 2, class: "k-codex"})), T3(TX.codex)),
    h("span", null, sw(sv("circle", {r: 3, class: "k-tract"}), sv("circle", {r: 6, class: "k-tract", transform: "translate(7,0)", opacity: .9})),
      L3("文書（丸の面積＝形態素の数）", "Text (circle area = number of morphemes)", "Texte (aire du cercle = nombre de morphèmes)")),
    h("span", null, sw(sv("circle", {r: 4, class: "k-tract"}), sv("circle", {r: 7, fill: "none", stroke: "var(--gold)", "stroke-width": 1.5})), L3("公開（人の手で注釈した版）", "Online (hand-annotated edition)", "En ligne (édition annotée)")),
    h("span", null, sw(sv("circle", {r: 4.5, class: "k-tract soon"})), L3("準備中（本文なし）", "Soon (no text yet)", "À venir (pas de texte)")),
    h("span", null, sw(sv("circle", {r: 4.5, class: "k-part"})), L3("全文テキストで分けた部分", "Part entered separately in the full text", "Partie saisie à part dans le texte intégral")),
    h("span", {class: "sub"}, L3("印の無い文書は暫定版（自動注釈）", "Texts without a mark are drafts (automatic annotation)", "Les textes sans marque sont provisoires (annotation automatique)")));
}

/* ============================================================
   ② 知識グラフ
   ============================================================ */
const KG = {nodes: [], edges: [], byId: new Map(), sel: null, hover: null, T: {k: 1, x: 0, y: 0}, built: false, wired: false, vis: null, raf: 0, alpha: 0, drag: null, fitted: false};
/* 並べ方: 文書は円周に写本ごとにまとめて並べ（並びは HOME と同じ。写本のあいだは少し空ける）、写本の点はその内側に置いて、
   どちらも動かさない。作品と人名などは円の内側に入れ、つながる文書の重み付きの中心（人名などは回数の平方根で重みを付ける）へ
   引きながら、互いに重ならないよう押し合わせる（力学モデル。動くのはこの 2 種類だけ）。1 つの文書にしか出ない名前はその文書の
   近くに、多くの文書に出る名前は真ん中に寄る。文書どうしの並行箇所・研究の関係は、円を横切る線になる */
const KG_R = 250;            // 文書の円の半径
const KG_IN = KG_R - 72;     // 作品・人名などが入る円の半径
const KG_LOD = 16;           // 人名などの名前を最初から出す数（出現の多い順）。ほかは拡大したとき・指したときに出す
const kgFixed = n => n.kind === "codex" || n.kind === "tract";
function kgModel() {
  const g = DATA.graph, nodes = [], edges = [];
  const add = n => { nodes.push(n); KG.byId.set(n.id, n); return n; };
  g.codices.forEach(c => {
    const cn = add({id: "c:" + c.id, kind: "codex", c, r: 6});
    c.tractates.forEach(t => {
      const tn = add({id: t.key, kind: "tract", t, r: Math.max(3, 10 * Math.sqrt((t.tokens || 0) / G.maxTok))});
      edges.push({id: "e:" + cn.id + ">" + tn.id, type: "contains", s: cn.id, t: tn.id});
    });
  });
  g.works.forEach(w => {
    const wn = add({id: "w:" + w.id, kind: "work", w, r: 6});
    w.members.forEach(k => edges.push({id: "e:" + wn.id + ">" + k, type: "work", s: k, t: wn.id}));
  });
  g.relations.forEach(r => edges.push({id: "e:" + r.type + ":" + r.a + ">" + r.b, type: r.type, s: r.a, t: r.b, rel: r}));
  const maxTotal = Math.max(1, ...g.names.map(n => n.total));
  const rank = g.names.slice().sort((a, b) => b.total - a.total).map(n => n.lemma);
  g.names.forEach(nm => {
    const nn = add({id: "n:" + nm.lemma, kind: "name", nm, r: 2.5 + 7.5 * Math.sqrt(nm.total / maxTotal), rank: rank.indexOf(nm.lemma)});
    Object.keys(nm.docs).forEach(k => edges.push({id: "e:" + nn.id + ">" + k, type: "name", s: k, t: nn.id, n: nm.docs[k]}));
  });
  KG.nodes = nodes; KG.edges = edges;
  kgInitPos();
}
/* 決まった初期位置（毎回同じ図になる） */
function kgInitPos() {
  const g = DATA.graph, GAP = 1.5;
  const slots = g.codices.reduce((s, c) => s + c.tractates.length, 0) + GAP * g.codices.length;
  const step = 2 * Math.PI / slots;
  let a = -Math.PI / 2 + step * GAP / 2;
  g.codices.forEach(c => {
    const a0 = a;
    c.tractates.forEach(t => { const n = KG.byId.get(t.key); n.ang = a; n.x = KG_R * Math.cos(a); n.y = KG_R * Math.sin(a); a += step; });
    const cn = KG.byId.get("c:" + c.id), am = (a0 + a - step) / 2;
    cn.ang = am; cn.x = (KG_R - 38) * Math.cos(am); cn.y = (KG_R - 38) * Math.sin(am);
    a += step * GAP;
  });
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const centroid = keys => {
    const ps = keys.map(k => KG.byId.get(k)).filter(Boolean), n = ps.length || 1;
    return [ps.reduce((s, p) => s + p.x, 0) / n, ps.reduce((s, p) => s + p.y, 0) / n];
  };
  KG.nodes.forEach(n => {
    n.vx = n.vy = 0; n.fx = n.fy = null;
    if (n.kind === "work") { const c = centroid(n.w.members); n.x = c[0] * 0.7; n.y = c[1] * 0.7; }
    else if (n.kind === "name") { const c = centroid(Object.keys(n.nm.docs)); n.x = c[0] * 0.6 + (rnd() - 0.5) * 30; n.y = c[1] * 0.6 + (rnd() - 0.5) * 30; }
  });
}
function kgFilters() {
  return {contains: $("#kgContains").checked, works: $("#kgWorks").checked, par: $("#kgPar").checked, names: $("#kgNames").checked,
    min: Math.max(1, parseInt($("#kgMin").value, 10) || 1)};
}
function kgVisible() {
  const f = kgFilters();
  const edges = KG.edges.filter(e => e.type === "contains" ? f.contains : e.type === "work" ? f.works
    : e.type === "parallel" || e.type === "study" ? f.par : e.type === "name" ? f.names && e.n >= f.min : true);
  const used = new Set();
  edges.forEach(e => { used.add(e.s); used.add(e.t); });
  const nodes = KG.nodes.filter(n => n.kind === "tract" || n.kind === "codex" && f.contains || used.has(n.id));
  const ids = new Set(nodes.map(n => n.id));
  return {nodes, edges: edges.filter(e => ids.has(e.s) && ids.has(e.t))};
}
function kgTick(V, alpha) {
  const N = V.nodes, E = V.edges, M = N.filter(n => !kgFixed(n) && n.fx == null);
  N.forEach(n => { if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; } });
  if (!M.length) return;
  const pull = new Map(M.map(n => [n, [0, 0, 0]]));
  E.forEach(e => {
    const s = KG.byId.get(e.s), t = KG.byId.get(e.t), m = pull.has(t) ? t : pull.has(s) ? s : null;
    if (!m) return;
    const o = m === t ? s : t, w = e.type === "name" ? Math.sqrt(e.n) : 1.5, acc = pull.get(m);
    acc[0] += o.x * w; acc[1] += o.y * w; acc[2] += w;
  });
  M.forEach(n => {
    const acc = pull.get(n);
    if (acc[2]) { n.vx += (acc[0] / acc[2] - n.x) * 0.1 * alpha; n.vy += (acc[1] / acc[2] - n.y) * 0.1 * alpha; }
  });
  // 押し合い（文字は横に並ぶので、縦の近さを重く見る）
  for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
    const a = M[i], b = M[j];
    let dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + 2.5 * dy * dy;
    if (l > 16900) continue;
    if (l < 1) { dx = i % 2 ? 0.7 : -0.7; dy = 0.7; l = 1.7; }
    const w = alpha * 150 / l;
    a.vx -= dx * w; a.vy -= dy * w; b.vx += dx * w; b.vy += dy * w;
  }
  M.forEach(n => {
    n.vx *= 0.55; n.vy *= 0.55; n.x += n.vx; n.y += n.vy;
    const r = Math.hypot(n.x, n.y);
    if (r > KG_IN) { n.x *= KG_IN / r; n.y *= KG_IN / r; }
  });
  for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
    const a = M[i], b = M[j], dx = b.x - a.x, dy = b.y - a.y, min = a.r + b.r + 5, l2 = dx * dx + dy * dy;
    if (l2 >= min * min) continue;
    const l = Math.sqrt(l2) || 0.01, push = (min - l) / l * 0.5;
    a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
  }
  // 文字の重なり（作品と、最初から名前を出す人名など）: 横に重なる組を縦に押し離す
  const lang = UL(), Lb = M.filter(n => n.kind === "work" || n.kind === "name" && n.rank < KG_LOD);
  Lb.forEach(n => { if (n.lwl !== lang) { n.lw = tw(kgLabel(n), 12); n.lwl = lang; } });
  for (let i = 0; i < Lb.length; i++) for (let j = i + 1; j < Lb.length; j++) {
    const a = Lb[i], b = Lb[j], sa = kgLabSpan(a), sb = kgLabSpan(b);
    if (sa[1] < sb[0] || sb[1] < sa[0]) continue;
    const dy = b.y - a.y;
    if (Math.abs(dy) >= 15) continue;
    const sg = dy > 0 || dy === 0 && i % 2 ? 1 : -1, push = (15 - Math.abs(dy)) / 2;
    a.y -= sg * push; b.y += sg * push;
  }
  // 写本の番号（動かない。点から円の中心の側へ 17px）にも重ならないよう、縦に押しのける
  const CX = V.nodes.filter(n => n.kind === "codex");
  CX.forEach(c => { if (c.lwl !== lang) { c.lw = tw(kgLabel(c), 11.5, false, 600); c.lwl = lang; } });
  Lb.forEach(n => {
    const sp = kgLabSpan(n);
    CX.forEach(c => {
      const lx = c.x - Math.cos(c.ang) * 17, ly = c.y - Math.sin(c.ang) * 17, hw = c.lw / 2 + 3, dy = n.y - ly;
      if (sp[1] < lx - hw || lx + hw < sp[0] || Math.abs(dy) >= 15) return;
      n.y += (dy >= 0 ? 1 : -1) * (15 - Math.abs(dy));
    });
  });
  M.forEach(n => { const r = Math.hypot(n.x, n.y); if (r > KG_IN) { n.x *= KG_IN / r; n.y *= KG_IN / r; } });
}
/* 点と文字が占める横の範囲（文字は円の中心の側に出る） */
function kgLabSpan(n) { return n.x > 0 ? [n.x - n.r - 4 - (n.lw || 0), n.x + n.r] : [n.x - n.r, n.x + n.r + 4 + (n.lw || 0)]; }
function kgSettle(V, iters) { let alpha = 1; const decay = 1 - Math.pow(0.002, 1 / iters); for (let i = 0; i < iters; i++) { kgTick(V, alpha); alpha *= 1 - decay; } }

function showKG(opt) {
  const box = $("#kgBox");
  if (!DATA.graph) { msg(box, TX.loading); return; }
  if (!KG.nodes.length) { kgModel(); KG.sel = Q0.get("node") || null; }
  if (opt.node) KG.sel = opt.node;
  if (KG.sel && !KG.byId.has(KG.sel)) KG.sel = null;
  wireKG();
  fontsReady().then(() => {
    if (!KG.built) { KG.vis = kgVisible(); kgSettle(KG.vis, 300); KG.built = true; }
    kgRender();
    if (!KG.fitted || opt.node) { kgFit(opt.node ? KG.sel : null); KG.fitted = true; }
    kgSide(); kgTable(); kgLegend(); kgOptions(); dirty.kg = false;
  });
}
function wireKG() {
  if (KG.wired) return;
  KG.wired = true;
  const re = () => { KG.vis = kgVisible(); kgSettle(KG.vis, 200); kgRender(); kgFit(); kgSide(); };
  ["#kgContains", "#kgWorks", "#kgPar", "#kgNames"].forEach(q => $(q).addEventListener("change", re));
  $("#kgMin").addEventListener("change", re);
  $("#kgIn").addEventListener("click", () => kgZoom(1.3));
  $("#kgOut").addEventListener("click", () => kgZoom(1 / 1.3));
  $("#kgFit").addEventListener("click", () => kgFit());
  $("#kgRelayout").addEventListener("click", () => { kgInitPos(); KG.vis = kgVisible(); kgSettle(KG.vis, 300); kgRender(); kgFit(); });
  const q = $("#kgQ");
  const find = () => {
    const v = norm(q.value);
    if (!v) return;
    const lab = n => norm(kgLabel(n)), full = n => norm(kgFull(n));
    const pool = KG.nodes;
    const hit = pool.find(n => lab(n) === v || full(n) === v || n.kind === "name" && norm(n.nm.lemma) === v)
      || pool.find(n => lab(n).indexOf(v) === 0 || full(n).indexOf(v) >= 0 || n.kind === "name" && norm(n.nm.lemma).indexOf(v) === 0);
    if (hit) kgSelect(hit.id, true);
  };
  q.addEventListener("change", find);
  q.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); find(); } });
}
/* 図の上の短い名前（写本はローマ数字、文書は略号）と、探す欄・横の欄・表で使う名前 */
function kgLabel(n) {
  if (n.kind === "codex") return n.c.id;
  if (n.kind === "tract") return shortSig(n.t.siglum);
  if (n.kind === "work") return tl(n.w.title);
  return nameLabel(n.nm);
}
function kgFull(n) {
  if (n.kind === "codex") return codexName(n.c.id);
  if (n.kind === "tract") return shortSig(n.t.siglum) + " " + tl(n.t.title);
  if (n.kind === "name") return nameLabel(n.nm) + " " + n.nm.lemma;
  return kgLabel(n);
}
const KIND = {codex: ["写本", "Codex", "Codex"], tract: ["文書", "Text", "Texte"], work: ["作品（同じ作品の写しをまとめる）", "Work (copies of one work)", "Œuvre (copies d’une même œuvre)"],
  name: ["人名・地名など（辞書の固有名詞）", "Name (proper noun in the lexicon)", "Nom (nom propre du lexique)"]};
function kgOptions() {
  const dlist = clear($("#kgList"));
  KG.nodes.forEach(n => dlist.append(h("option", {value: kgFull(n)})));
}
const KG_ORDER = ["name", "contains", "work", "study", "parallel"];   // 線を描く順（後ろほど上）
function kgRender() {
  const box = $("#kgBox");
  clear(box);
  const V = KG.vis;
  const svg = sv("svg", {width: "100%", height: "100%", role: "img",
    "aria-label": T3(["知識グラフ。点の一覧と関係は、右の欄と下の表で読めます。", "Knowledge graph. The points and relations can be read in the panel on the right and in the table below.", "Graphe de connaissances. Points et relations sont lisibles dans le panneau de droite et dans le tableau ci-dessous."])});
  const bg = sv("rect", {x: -5000, y: -5000, width: 10000, height: 10000, fill: "transparent"});
  const vp = sv("g", {class: "vp"});
  svg.append(vp);
  vp.append(bg);
  const ge = sv("g"), gn = sv("g");
  vp.append(ge, gn);
  const maxN = Math.max(1, ...V.edges.filter(e => e.type === "name").map(e => e.n));
  V.edges.slice().sort((a, b) => KG_ORDER.indexOf(a.type) - KG_ORDER.indexOf(b.type)).forEach(e => {
    const chord = e.type === "parallel" || e.type === "study";   // 文書どうしは、円の内側へたわむ曲線
    const ln = sv(chord ? "path" : "line", {class: "e-" + e.type, "data-e": e.id});
    if (e.type === "name") ln.setAttribute("stroke-width", (0.7 + 2.3 * Math.sqrt(e.n / maxN)).toFixed(2));
    e.el = ln; ge.append(ln);
    e.hit = chord ? sv("path", {class: "e-hit", "data-e": e.id}) : null;
    if (e.hit) ge.append(e.hit);
  });
  V.nodes.forEach(n => {
    const g = sv("g", {class: "node k-" + n.kind + "-g" + (n.id === KG.sel ? " sel" : ""), "data-id": n.id});
    g.append(sv("circle", {class: "hit", r: Math.max(12, n.r + 5)}));
    if (n.kind === "codex") g.append(sv("rect", {x: -6, y: -6, width: 12, height: 12, rx: 2, class: "k-codex"}));
    else if (n.kind === "work") g.append(sv("path", {d: `M0,${-n.r - 2}L${n.r + 2},0L0,${n.r + 2}L${-n.r - 2},0Z`, class: "k-work"}));
    else g.append(sv("circle", {r: n.r, class: n.kind === "tract" ? "k-tract" + (n.t.status === "soon" ? " soon" : "") : "k-name"}));
    g.append(sv("circle", {class: "ring", r: n.r + 4}));
    let t;
    if (n.kind === "tract") {   // 円の外向きに
      const deg = n.ang * 180 / Math.PI, flip = Math.cos(n.ang) < 0;
      t = sv("text", {class: "halo", dy: "0.35em", style: "font-size:11.5px", x: flip ? -(n.r + 5) : n.r + 5, "text-anchor": flip ? "end" : "start",
        transform: `rotate(${deg.toFixed(2)})` + (flip ? " rotate(180)" : "")}, kgLabel(n));
    } else if (n.kind === "codex") {   // 円の内向きに、ローマ数字だけ
      t = sv("text", {class: "halo soft", dy: "0.35em", style: "font-size:11.5px; font-weight:600", "text-anchor": "middle",
        x: (-Math.cos(n.ang) * 17).toFixed(1), y: (-Math.sin(n.ang) * 17).toFixed(1)}, kgLabel(n));
    } else {   // 円の中心の側に（外側の文書の略号に重ならないように）。向きは kgPaint で決める
      t = sv("text", {class: "halo" + (n.kind === "name" && !tl(n.nm.label) ? " cop" : "") + (n.kind === "name" && n.rank >= KG_LOD ? " lod" : ""),
        dy: "0.35em", style: n.kind === "work" ? "font-size:12px; font-weight:500" : "font-size:11.5px"}, kgLabel(n));
      n.txt = t;
    }
    g.append(t);
    n.el = g; gn.append(g);
  });
  box.append(svg);
  KG.svg = svg; KG.vp = vp;
  kgPaint();
  kgApplyT();
  kgFocus(KG.sel);
  kgPointer(svg);
}
function kgPaint() {
  const f = v => v.toFixed(1);
  KG.vis.edges.forEach(e => {
    const s = KG.byId.get(e.s), t = KG.byId.get(e.t);
    if (e.el.tagName === "path") {
      const cx = (s.x + t.x) / 2 * 0.35, cy = (s.y + t.y) / 2 * 0.35;
      const d = `M${f(s.x)},${f(s.y)}Q${f(cx)},${f(cy)} ${f(t.x)},${f(t.y)}`;
      e.el.setAttribute("d", d);
      if (e.hit) e.hit.setAttribute("d", d);
    } else {
      e.el.setAttribute("x1", f(s.x)); e.el.setAttribute("y1", f(s.y));
      e.el.setAttribute("x2", f(t.x)); e.el.setAttribute("y2", f(t.y));
    }
  });
  KG.vis.nodes.forEach(n => {
    n.el.setAttribute("transform", `translate(${f(n.x)},${f(n.y)})`);
    if (n.txt) { const inward = n.x > 0; n.txt.setAttribute("x", inward ? -(n.r + 4) : n.r + 4); n.txt.setAttribute("text-anchor", inward ? "end" : "start"); }
  });
}
function kgApplyT() {
  if (!KG.vp) return;
  KG.vp.setAttribute("transform", `translate(${KG.T.x.toFixed(1)},${KG.T.y.toFixed(1)}) scale(${KG.T.k.toFixed(4)})`);
  KG.svg.classList.toggle("zoom", KG.T.k >= 1.6);   // 大きくしたら、すべての名前を出す
}
function kgSize() { const r = $("#kgBox").getBoundingClientRect(); return [r.width || 800, r.height || 600]; }
function kgFit(centerId) {
  const [W, Hh] = kgSize();
  const N = KG.vis.nodes;
  if (!N.length) return;
  if (centerId && KG.byId.has(centerId)) {
    const n = KG.byId.get(centerId), k = Math.max(KG.T.k, 1.2);
    KG.T = {k, x: W / 2 - n.x * k, y: Hh / 2 - n.y * k};
    kgApplyT(); return;
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  N.forEach(n => {
    add(n.x - n.r, n.y - n.r); add(n.x + n.r, n.y + n.r);
    if (n.kind === "tract") { const d = KG_R + n.r + 8 + tw(kgLabel(n), 11.5); add(d * Math.cos(n.ang), d * Math.sin(n.ang)); }
    else if (n.txt && !(n.kind === "name" && n.rank >= KG_LOD)) add(n.x + (n.x > 0 ? -1 : 1) * (n.r + 6 + tw(kgLabel(n), 12)), n.y);
  });
  const k = Math.max(0.15, Math.min(2.2, Math.min((W - 24) / (x1 - x0), (Hh - 24) / (y1 - y0))));
  KG.T = {k, x: W / 2 - (x0 + x1) / 2 * k, y: Hh / 2 - (y0 + y1) / 2 * k};
  kgApplyT();
}
function kgZoom(f, cx, cy) {
  const [W, Hh] = kgSize();
  if (cx == null) { cx = W / 2; cy = Hh / 2; }
  const k = Math.max(0.12, Math.min(5, KG.T.k * f)), r = k / KG.T.k;
  KG.T = {k, x: cx - (cx - KG.T.x) * r, y: cy - (cy - KG.T.y) * r};
  kgApplyT();
}
/* 作品・人名などの点は引っぱって動かせる（放した所に留まる。「並べ直す」で元に戻る）。写本・文書の点と背景を引くと図が動く。
   拡大縮小は Ctrl／⌘＋ホイールと 2 本指のピンチ */
function kgPointer(svg) {
  const pts = new Map();
  let pan = null, pinch = null;
  const local = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const world = (x, y) => [(x - KG.T.x) / KG.T.k, (y - KG.T.y) / KG.T.k];
  svg.addEventListener("pointerdown", e => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pts.set(e.pointerId, local(e));
    svg.setPointerCapture(e.pointerId);
    const g = e.target.closest(".node");
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = {d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, T: Object.assign({}, KG.T), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]};
      pan = null; KG.drag = null;
      return;
    }
    const n = g && KG.byId.get(g.getAttribute("data-id"));
    if (n && !kgFixed(n)) KG.drag = {n, start: local(e), moved: false};
    else pan = {start: local(e), T: Object.assign({}, KG.T), moved: false, node: n ? n.id : null};
  });
  svg.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) {
      const g = e.target.closest(".node"), eh = !g && e.target.closest(".e-hit");
      if (g) kgHover(g.getAttribute("data-id"), e);
      else if (eh) { if (KG.hover) kgHover(null); kgEdgeTip(eh.getAttribute("data-e"), e); }
      else { if (KG.hover) kgHover(null); tipHide(); }
      return;
    }
    const p = local(e);
    pts.set(e.pointerId, p);
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const k = Math.max(0.12, Math.min(5, pinch.T.k * d / pinch.d)), r = k / pinch.T.k;
      KG.T = {k, x: pinch.c[0] - (pinch.c[0] - pinch.T.x) * r, y: pinch.c[1] - (pinch.c[1] - pinch.T.y) * r};
      kgApplyT(); return;
    }
    if (KG.drag) {
      if (!KG.drag.moved && Math.hypot(p[0] - KG.drag.start[0], p[1] - KG.drag.start[1]) < 4) return;
      KG.drag.moved = true;
      tipHide();
      const w = world(p[0], p[1]);
      KG.drag.n.fx = KG.drag.n.x = w[0]; KG.drag.n.fy = KG.drag.n.y = w[1];
      kgRun();
    } else if (pan) {
      const dx = p[0] - pan.start[0], dy = p[1] - pan.start[1];
      if (!pan.moved && Math.hypot(dx, dy) < 4) return;
      pan.moved = true;
      tipHide();
      KG.T = {k: pan.T.k, x: pan.T.x + dx, y: pan.T.y + dy};
      kgApplyT();
    }
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pinch) { if (pts.size < 2) pinch = null; return; }
    if (KG.drag) {
      const d = KG.drag;
      KG.drag = null;
      if (!d.moved && e.type === "pointerup") kgSelect(d.n.id);
      else kgRun();
    } else if (pan) {
      if (!pan.moved && e.type === "pointerup") kgSelect(pan.node);
      pan = null;
    }
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse" && !pts.size) kgHover(null); });
  svg.addEventListener("wheel", e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const p = local(e);
    kgZoom(Math.exp(-e.deltaY * 0.0025), p[0], p[1]);
  }, {passive: false});
}
/* 点を動かしているあいだと放した後しばらく、ほかの点を動かす（requestAnimationFrame） */
function kgRun() {
  KG.alpha = Math.max(KG.alpha, 0.25);
  if (KG.raf) return;
  const step = () => {
    kgTick(KG.vis, KG.alpha);
    KG.alpha *= KG.drag ? 1 : 0.93;
    kgPaint();
    if (KG.alpha > 0.01 || KG.drag) KG.raf = requestAnimationFrame(step); else { KG.raf = 0; KG.alpha = 0; }
  };
  KG.raf = requestAnimationFrame(step);
}
function kgNeighbours(id) {
  const out = new Set([id]);
  KG.vis.edges.forEach(e => { if (e.s === id) out.add(e.t); if (e.t === id) out.add(e.s); });
  return out;
}
/* 指した点（なければ選んだ点）とその隣だけを濃く出し、隣の名前は小さい点でも文字を出す */
function kgFocus(id) {
  const nb = id ? kgNeighbours(id) : null;
  KG.vis.nodes.forEach(n => { n.el.classList.toggle("dim", !!nb && !nb.has(n.id)); n.el.classList.toggle("nb", !!nb && nb.has(n.id)); });
  KG.vis.edges.forEach(e => e.el.classList.toggle("dim", !!nb && e.s !== id && e.t !== id));
}
function kgHover(id, e) {
  if (id === KG.hover && id) { tipShow(e.clientX, e.clientY, b => kgTip(KG.byId.get(id), b)); return; }
  KG.hover = id;
  kgFocus(id || KG.sel);
  if (!id) { tipHide(); return; }
  tipShow(e.clientX, e.clientY, b => kgTip(KG.byId.get(id), b));
}
/* 文書どうしの線（並行箇所・研究）を指したとき */
function kgEdgeTip(id, ev) {
  const e = KG.vis.edges.find(x => x.id === id);
  if (!e) return;
  const a = kgFull(KG.byId.get(e.s)), b2 = kgFull(KG.byId.get(e.t));
  tipShow(ev.clientX, ev.clientY, b => b.append(...(e.type === "parallel"
    ? tipLine(T3(TX.parallels) + " — " + L3(fmt(e.rel.links) + " 組", fmt(e.rel.links) + " pairs", fmt(e.rel.links) + " paires"), a + " ↔ " + b2, "data/parallels.xml")
    : tipLine(T3(TX.study), a + " ↔ " + b2, e.rel.note ? (e.rel.note[UL()] || e.rel.note.en || "") : ""))));
}
function kgTip(n, b) {
  const deg = KG.vis.edges.filter(e => e.s === n.id || e.t === n.id).length;
  if (n.kind === "tract") b.append(...tipLine(shortSig(n.t.siglum) + " " + tl(n.t.title), T3(STATUS_LONG[n.t.status] || STATUS_LONG.draft),
    n.t.tokens ? fmt(n.t.tokens) + " " + T3(TX.morphemes).toLowerCase() : ""));
  else if (n.kind === "name") b.append(...tipLine(nameLabel(n.nm), cop(n.nm.lemma),
    L3(`全文テキストに ${fmt(n.nm.total)} 回・${Object.keys(n.nm.docs).length} 文書`, `${fmt(n.nm.total)} times in ${Object.keys(n.nm.docs).length} texts`, `${fmt(n.nm.total)} fois dans ${Object.keys(n.nm.docs).length} textes`)));
  else b.append(...tipLine(kgFull(n), T3(KIND[n.kind]), L3(`つながり ${deg}`, `${deg} links`, `${deg} liens`)));
}
function kgSelect(id, center) {
  KG.sel = id && KG.byId.has(id) ? id : null;
  if (KG.sel && KG.vis && !KG.vis.nodes.some(n => n.id === KG.sel)) {   // 絞り込みで隠れている点は、絞り込みを緩めて出す
    const n = KG.byId.get(KG.sel);
    if (n.kind === "name") { $("#kgNames").checked = true; const m = Math.max(...Object.values(n.nm.docs)); if (m < kgFilters().min) $("#kgMin").value = m; }
    if (n.kind === "work") $("#kgWorks").checked = true;
    if (n.kind === "codex") $("#kgContains").checked = true;
    KG.vis = kgVisible(); kgSettle(KG.vis, 200); kgRender();
  }
  if (KG.vis) KG.vis.nodes.forEach(n => n.el.classList.toggle("sel", n.id === KG.sel));
  kgFocus(KG.sel);
  if (center && KG.sel) kgFit(KG.sel);
  kgSide();
  writeUrl();
  if (KG.sel) keepAbove(KG.byId.get(KG.sel).el);
}
/* 画面の下のカードを閉じる（点の選択を外す）。キーボードで閉じたときは、点を探す欄へ */
function kgClose(back) {
  kgSelect(null);
  if (back) $("#kgQ").focus();
}
function kgSide() {
  const side = clear($("#kgSide"));
  const n = KG.sel && KG.byId.get(KG.sel);
  kgSideFill(side, n);
  sheet(side, !!n, kgClose);
}
function kgSideFill(side, n) {
  if (!n) {
    const g = DATA.graph;
    side.append(h("h3", null, T3(["知識グラフ", "Knowledge graph", "Graphe de connaissances"])),
      dl([[T3(TX.codex), fmt(g.codices.length)], [T3(TX.texts), fmt(KG.nodes.filter(x => x.kind === "tract" && x.t.counted !== false).length)],
        [T3(["作品", "Works", "Œuvres"]), fmt(g.works.length)], [T3(TX.names), fmt(g.names.length)],
        [T3(["表示中の関係", "Relations shown", "Relations affichées"]), fmt(KG.vis ? KG.vis.edges.length : 0)]]),
      h("p", {class: "sub"}, L3("点を押すか、上の欄で探すと、その点のつながりがここに出ます。", "Click a point, or search above, to list its links here.", "Cliquez sur un point, ou cherchez-le ci-dessus, pour lister ses liens ici.")));
    return;
  }
  if (n.kind === "tract") { side.append(...tractInfo(n.t, "kg")); return; }
  if (n.kind === "codex") {
    side.append(h("h3", null, codexName(n.c.id)), h("p", {class: "sub"}, T3(KIND.codex)),
      h("ul", null, n.c.tractates.map(t => h("li", null, linkBtn(tractLabel(t), () => kgSelect(t.key, true))))),
      links(linkBtn(T3(TX.inTree), () => go("tree", {sel: "c-" + n.c.id}))));
    return;
  }
  if (n.kind === "work") {
    side.append(h("h3", null, tl(n.w.title)), h("p", {class: "sub"}, T3(KIND.work)),
      h("ul", null, n.w.members.map(k => h("li", null, linkBtn(tractLabel(G.tract.get(k)), () => kgSelect(k, true))))));
    return;
  }
  const nm = n.nm, lexId = nm.lex;
  const docs = Object.keys(nm.docs).sort((a, b) => nm.docs[b] - nm.docs[a]);
  side.append(h("h3", null, nameLabel(nm), " ", cop(nm.lemma)),
    h("p", {class: "sub"}, T3(KIND.name)),
    ["ja", "en", "fr"].some(l => nm.label[l]) ? h("p", {class: "sub"}, ["ja", "en", "fr"].map(l => nm.label[l]).filter(Boolean).join(" / ")) : null,
    dl([[L3("出現", "Occurrences", "Occurrences"), L3(`${fmt(nm.total)} 回・${docs.length} 文書`, `${fmt(nm.total)} in ${docs.length} texts`, `${fmt(nm.total)} dans ${docs.length} textes`)]]),
    links(lexId ? A(lexiconHref(lexId), T3(TX.inLexicon)) : null, A(searchHref(nm.lemma), T3(TX.searchEx)),
      linkBtn(T3(TX.inLex), () => go("lex", {lemma: nm.lemma}))),
    h("h4", null, L3("文書ごとの数", "Per text", "Par texte")),
    h("ul", {class: "gp-rel"}, docs.map(k => h("li", null, linkBtn(tractLabel(G.tract.get(k)), () => kgSelect(k, true)), h("span", {class: "n"}, times(nm.docs[k]))))),
    h("p", {class: "sub"}, L3("数は全文テキストの自動解析のレンマによるもので、確かめていません。", "Counts come from the lemmas of the automatic analysis and are unchecked.", "Les décomptes viennent des lemmes de l’analyse automatique et ne sont pas vérifiés.")));
}
function kgTable() {
  const w = clear($("#kgTable .gp-tw"));
  const TN = {contains: ["写本への収録", "In codex", "Dans le codex"], work: ["同じ作品", "Same work", "Même œuvre"], parallel: ["並行箇所", "Parallel passages", "Passages parallèles"],
    study: ["研究で論じられた関連", "Discussed in the literature", "Lien étudié"], name: ["出現（自動解析）", "Occurrence (automatic analysis)", "Occurrence (analyse automatique)"]};
  const SRC = {contains: "HOME", work: "scripts/build_graphs.py (WORKS)", parallel: "data/parallels.xml", study: "data/catalog.xml", name: "data/lexicon.xml × CoNLL-U"};
  const lab = id => { const n = KG.byId.get(id); return n ? kgFull(n) : id; };
  const order = ["contains", "work", "parallel", "study", "name"];
  const rows = KG.edges.slice().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (b.n || 0) - (a.n || 0));
  w.append(h("table", null, h("thead", null, h("tr", null, [T3(["関係", "Relation", "Relation"]), T3(["から", "From", "De"]), T3(["へ", "To", "À"]),
    T3(["数", "Count", "Nombre"]), T3(["出どころ", "Source", "Source"])].map(x => h("th", null, x)))),
    h("tbody", null, rows.map(e => h("tr", null, h("td", null, T3(TN[e.type])), h("td", null, lab(e.s)), h("td", null, lab(e.t)),
      h("td", {class: "num"}, e.type === "name" ? fmt(e.n) : e.type === "parallel" ? fmt(e.rel.links) : ""), h("td", null, SRC[e.type]))))));
}
function kgLegend() {
  const lg = clear($("#kgLegend"));
  const sw = (...kids) => sv("svg", {viewBox: "-11 -7 22 14", "aria-hidden": "true"}, ...kids);
  lg.append(
    h("span", null, sw(sv("rect", {x: -6, y: -6, width: 12, height: 12, rx: 2, class: "k-codex"})), T3(TX.codex)),
    h("span", null, sw(sv("circle", {r: 5.5, class: "k-tract"})), L3("文書（面積＝形態素の数）", "Text (area = morphemes)", "Texte (aire = morphèmes)")),
    h("span", null, sw(sv("path", {d: "M0,-6L6,0L0,6L-6,0Z", class: "k-work"})), L3("作品", "Work", "Œuvre")),
    h("span", null, sw(sv("circle", {r: 4.5, class: "k-name"})), L3("人名・地名など（面積＝出現数）", "Name (area = occurrences)", "Nom (aire = occurrences)")),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "e-parallel"})), T3(TX.parallels)),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "e-study"})), L3("研究", "Study", "Étude")),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "e-work"})), T3(TX.sameWork)),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "e-name", "stroke-width": 2})), L3("出現（太さ＝回数）", "Occurrence (width = count)", "Occurrence (épaisseur = nombre)")),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "e-contains"})), L3("写本への収録", "In codex", "Dans le codex")));
}

/* ============================================================
   ③ 係り受けの木
   ============================================================ */
/* zoom: −／＋ で決めた倍率。fit: 〈全体を表示〉が押されている間は、文ごとに枠の幅に合わせて縮める（0.35〜1 倍）。k: いま描いている倍率 */
/* layout: 〈横に広げる〉"h"・〈縦に並べる〉"v" で選んだ並べ方（null なら枠の幅で決める）。vert: いまの描き方が縦か。shown: いま描いている形態素 */
const DEP = {doc: null, sents: null, sent: null, sel: 0, hl: [], sub: 0, zoom: 1, fit: false, k: 1, layout: null, vert: false, bw: 0, shown: null, hits: [], q: "", wired: false, loading: null};
function parseConllu(text) {
  const out = [];
  let cur = null;
  text.split("\n").forEach(line => {
    if (line.slice(0, 12) === "# sent_id = ") {
      const id = line.slice(12).trim(), n = parseInt(id.slice(id.lastIndexOf("-") + 1), 10);
      cur = {id, n: n || out.length + 1, tei: "", toks: [], mwt: []};
      out.push(cur);
      return;
    }
    if (!cur) return;
    if (line.slice(0, 10) === "# tei_s = ") { cur.tei = line.slice(10).trim(); return; }
    if (!line || line[0] === "#") return;
    const c = line.split("\t");
    if (c.length < 10) return;
    if (c[0].indexOf("-") > 0) { const ab = c[0].split("-"); cur.mwt.push({a: +ab[0], b: +ab[1], form: c[1]}); return; }
    if (c[0].indexOf(".") >= 0) return;
    const misc = {};
    c[9].split("|").forEach(kv => { const i = kv.indexOf("="); if (i > 0) misc[kv.slice(0, i)] = kv.slice(i + 1); });
    const pos = sitePos(c[4]);
    let lemma = c[2] === "_" ? "" : c[2];
    if (pos === "PPER" || pos === "ART") lemma = misc.Norm || c[1];
    cur.toks.push({id: +c[0], form: c[1], lemma, pos, xpos: c[4], head: parseInt(c[6], 10) || 0, rel: c[7], grc: misc.Lang === "grc"});
  });
  out.forEach(s => {
    s.byId = new Map(s.toks.map(t => [t.id, t]));
    s.groups = [];
    let k = 0;
    while (k < s.toks.length) {
      const t = s.toks[k], m = s.mwt.find(x => x.a === t.id);
      if (m) { const g = s.toks.filter(x => x.id >= m.a && x.id <= m.b); s.groups.push(g); k += g.length || 1; }
      else { s.groups.push([t]); k++; }
    }
  });
  return out;
}
function loadDoc(key) {
  const d = G.doc.get(key);
  if (!d) return Promise.reject(new Error("doc " + key));
  if (DATA.conllu.has(key)) return Promise.resolve(DATA.conllu.get(key));
  return fetch(d.conllu).then(r => { if (!r.ok) throw new Error(d.conllu + " " + r.status); return r.text(); })
    .then(t => { const s = parseConllu(t); DATA.conllu.set(key, s); return s; });
}
function showDep(opt) {
  const box = $("#depBox");
  if (!DATA.graph) { msg(box, TX.loading); return; }
  wireDep();
  depOptions();
  const key = opt.doc || (DEP.doc ? DEP.doc.key : Q0.get("doc")) || "III-3";
  const s = opt.s || (opt.doc ? 1 : DEP.sent ? DEP.sent.n : parseInt(Q0.get("s"), 10) || 1);
  const w = opt.w != null ? opt.w : (opt.doc ? 0 : DEP.sel || parseInt(Q0.get("w"), 10) || 0);
  depOpen(G.doc.has(key) ? key : DATA.graph.docs[0].key, s, w, opt.hl || []);
}
function depOptions() {
  const sel = $("#depDoc");
  const val = DEP.doc ? DEP.doc.key : "";
  clear(sel);
  const byCodex = new Map();
  DATA.graph.docs.forEach(d => {
    const c = (G.codexOf.get(d.tree) || {}).id || "";
    if (!byCodex.has(c)) byCodex.set(c, []);
    byCodex.get(c).push(d);
  });
  byCodex.forEach((list, c) => sel.append(h("optgroup", {label: codexName(c)},
    list.map(d => h("option", {value: d.key}, shortSig(d.siglum) + " " + tl(d.title) + " — " + L3(fmt(d.sentences) + " 文", fmt(d.sentences) + " sentences", fmt(d.sentences) + " phrases"))))));
  if (val) sel.value = val;
}
function wireDep() {
  if (DEP.wired) return;
  DEP.wired = true;
  $("#depDoc").addEventListener("change", e => depOpen(e.target.value, 1, 0));
  $("#depPrev").addEventListener("click", () => depStep(-1));
  $("#depNext").addEventListener("click", () => depStep(1));
  $("#depS").addEventListener("change", e => { const i = parseInt(e.target.value, 10); if (DEP.sents) depShow(Math.max(1, Math.min(DEP.sents.length, i || 1)) - 1, 0); });
  /* −／＋ は、いま見えている所の真ん中を保ったまま拡大縮小する（〈全体を表示〉は外れる） */
  const zoom = f => {
    const box = $("#depBox"), c = box.scrollWidth > box.clientWidth ? (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth : 0.5;
    DEP.zoom = Math.max(0.35, Math.min(2, (DEP.k || DEP.zoom) * f));
    depFitMode(false);
    depRender();
    box.scrollLeft = Math.max(0, c * box.scrollWidth - box.clientWidth / 2);
  };
  $("#depIn").addEventListener("click", () => zoom(1.2));
  $("#depOut").addEventListener("click", () => zoom(1 / 1.2));
  $("#depFit").addEventListener("click", () => { depFitMode(!DEP.fit); depRender(); });
  $("#depH").addEventListener("click", () => { DEP.layout = "h"; depRender(); });
  $("#depV").addEventListener("click", () => { DEP.layout = "v"; depRender(); });
  $("#depGloss").addEventListener("change", () => { if ($("#depGloss").checked) loadLex().then(depRender); else depRender(); });
  const q = $("#depQ");
  let timer = 0;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => depFind(q.value, false), 250); });
  q.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); depFind(q.value, true); } });
  $("#depHitPrev").addEventListener("click", () => depHitStep(-1));
  $("#depHitNext").addEventListener("click", () => depHitStep(1));
}
function depFitMode(on) { DEP.fit = !!on; $("#depFit").setAttribute("aria-pressed", DEP.fit ? "true" : "false"); }
function depOpen(key, s, w, hl) {
  const d = G.doc.get(key);
  DEP.doc = d;
  $("#depDoc").value = key;
  const box = $("#depBox");
  msg(box, TX.loading);
  const token = DEP.loading = key + ":" + s;
  Promise.all([loadDoc(key), loadPos(), fontsReady()]).then(([sents]) => {
    if (DEP.loading !== token) return;
    DEP.sents = sents;
    $("#depS").max = sents.length;
    $("#depOf").textContent = "/ " + fmt(sents.length);
    let i = sents.findIndex(x => x.n === s);
    if (i < 0) i = Math.max(0, Math.min(sents.length - 1, s - 1));
    if (DEP.q) depFind(DEP.q, false, true);
    depShow(i, w, hl);
  }).catch(() => msg(box, TX.failed));
}
function depStep(d) { if (!DEP.sents) return; const i = DEP.sents.indexOf(DEP.sent) + d; if (i >= 0 && i < DEP.sents.length) depShow(i, 0); }
function depShow(i, w, hl) {
  DEP.sent = DEP.sents[i];
  DEP.sel = w && DEP.sent.byId.has(w) ? w : 0;
  DEP.hl = (hl || []).filter(x => DEP.sent.byId.has(x));
  DEP.sub = 0;
  $("#depS").value = DEP.sent.n;
  $("#depPrev").disabled = i === 0;
  $("#depNext").disabled = i === DEP.sents.length - 1;
  if (DEP.sel === 0 && DEP.hl.length) DEP.sel = DEP.hl[DEP.hl.length - 1];
  depRender();
  writeUrl();
}
/* この文書の中でレンマか語形を探す（完全一致。無ければ前方一致） */
function depFind(v, jump, keep) {
  DEP.q = v;
  const q = norm(v), hitsEl = $("#depHits"), nEl = $("#depHitN");
  DEP.hits = [];
  if (!q || !DEP.sents) { hitsEl.hidden = true; nEl.textContent = ""; if (!keep) depRender(); return; }
  const test = (t, f) => f(norm(t.lemma)) || f(norm(t.form));
  let fn = x => x === q;
  DEP.sents.forEach((s, i) => { if (s.toks.some(t => test(t, fn))) DEP.hits.push(i); });
  if (!DEP.hits.length) { fn = x => x.indexOf(q) === 0; DEP.sents.forEach((s, i) => { if (s.toks.some(t => test(t, fn))) DEP.hits.push(i); }); }
  DEP.hitFn = t => test(t, fn);
  hitsEl.hidden = !DEP.hits.length;
  nEl.textContent = DEP.hits.length ? L3(`${fmt(DEP.hits.length)} 文`, `${fmt(DEP.hits.length)} sentences`, `${fmt(DEP.hits.length)} phrases`)
    : L3("見つかりません", "Not found", "Introuvable");
  if (jump && DEP.hits.length) { const cur = DEP.sents.indexOf(DEP.sent); const nx = DEP.hits.find(i => i >= cur); depShow(nx == null ? DEP.hits[0] : nx, 0); }
  else if (!keep) depRender();
}
function depHitStep(d) {
  if (!DEP.hits.length) return;
  const cur = DEP.sents.indexOf(DEP.sent);
  const nx = d > 0 ? DEP.hits.find(i => i > cur) : DEP.hits.slice().reverse().find(i => i < cur);
  depShow(nx == null ? (d > 0 ? DEP.hits[0] : DEP.hits[DEP.hits.length - 1]) : nx, 0);
}
function depSubtree(s, root) {
  const kids = new Map();
  s.toks.forEach(t => { if (!kids.has(t.head)) kids.set(t.head, []); kids.get(t.head).push(t.id); });
  const out = new Set([root]), st = [root];
  while (st.length) { const x = st.pop(); (kids.get(x) || []).forEach(k => { if (!out.has(k)) { out.add(k); st.push(k); } }); }
  return out;
}
/* 縦に並べるか。〈横に広げる〉〈縦に並べる〉で選んでいなければ、枠が狭い（560px 未満。写本の木が字下げになるのと同じ幅）ときは縦 */
function depVertical(box) {
  if (DEP.layout) return DEP.layout === "v";
  return (box.clientWidth || document.documentElement.clientWidth) < 560;
}
function depRender() {
  const s = DEP.sent;
  if (!s) return;
  const box = clear($("#depBox"));
  const gloss = $("#depGloss").checked;
  const only = DEP.sub ? depSubtree(s, DEP.sub) : null;
  const toks = DEP.shown = only ? s.toks.filter(t => only.has(t.id)) : s.toks;
  const inSet = new Set(toks.map(t => t.id));
  const vert = DEP.vert = depVertical(box);
  DEP.bw = box.clientWidth;
  $("#depH").setAttribute("aria-pressed", vert ? "false" : "true");
  $("#depV").setAttribute("aria-pressed", vert ? "true" : "false");
  $("#depZoom").hidden = vert;   // 縦は枠の幅に合わせて字下げを決め、いつも等倍で描く（拡大縮小なし）
  // 深さ（根からの段）
  const kids = new Map();
  toks.forEach(t => { const hd = inSet.has(t.head) ? t.head : 0; if (!kids.has(hd)) kids.set(hd, []); kids.get(hd).push(t); });
  const depth = new Map(), q = (kids.get(0) || []).map(t => [t, 0]);
  while (q.length) { const [t, d] = q.shift(); if (depth.has(t.id)) continue; depth.set(t.id, d); (kids.get(t.id) || []).forEach(k => q.push([k, d + 1])); }
  toks.forEach(t => { if (!depth.has(t.id)) depth.set(t.id, 0); });   // 念のため（循環など）
  const maxD = Math.max(0, ...depth.values());
  const hitFn = DEP.q && DEP.hitFn ? DEP.hitFn : null;
  const sel = DEP.sel && inSet.has(DEP.sel) ? DEP.sel : 0;
  const subSel = sel ? depSubtree(s, sel) : null;
  const avail = box.clientWidth - 2;
  const pos = new Map(), ge = sv("g", {"aria-hidden": "true"}), gn = sv("g");
  let W, Hh, k, BH, PAD, ROW = 0;
  if (vert) {
    /* 縦: 語順に 1 行 1 形態素。字下げが根からの深さ。係り先の枠の左下から線を下ろし（前にある語へは上げ）、
       右に折れて係る語の枠へ。関係の名前は枠の右。木が交差しなければ、線は間の行の枠の左を通る */
    const TOP = 6;
    ROW = gloss ? 46 : 34; BH = gloss ? 38 : 26; PAD = 12;
    const rows = toks.map(t => {
      const gl = gloss ? glossShort(t) : "", pt = t.pos + (t.grc ? " · grc" : ""), fw = tw(t.form, 15, true);
      const lab = inSet.has(t.head) ? t.rel : only && t.id === DEP.sub ? t.rel : "root";
      return {gl, pt, fw, w: Math.max(fw + 6 + tw(pt, 10), gl ? tw(gl, 10) : 0, 22) + 16, lab, lw: tw(lab, 10)};
    });
    // 字下げの幅（12〜18）: いちばん深い行まで枠に収まる範囲で広く
    const room = (avail > 0 ? avail : 340) - 2 * PAD;
    let IND = 18;
    toks.forEach((t, i) => { const d = depth.get(t.id), r = rows[i]; if (d) IND = Math.min(IND, Math.floor((room - r.w - 6 - r.lw) / d)); });
    IND = Math.max(12, IND);
    const TX = Math.round(IND * 0.45), R = Math.max(2, Math.min(5, IND - TX - 2));
    W = 0;
    toks.forEach((t, i) => {
      const r = rows[i], x0 = PAD + depth.get(t.id) * IND;
      pos.set(t.id, Object.assign(r, {x0, y: TOP + i * ROW + ROW / 2}));
      W = Math.max(W, x0 + r.w + 6 + r.lw + PAD);
    });
    if (avail > W) W = avail;   // 行は枠の右端まで（どこを押してもその形態素を選ぶ）
    Hh = TOP * 2 + toks.length * ROW;
    k = 1;
    const hot = [];   // 選んだ語への線は、兄弟の線に隠れないよう最後に描く
    toks.forEach(t => {
      const p = pos.get(t.id), hd = inSet.has(t.head) ? pos.get(t.head) : null, on = t.id === sel;
      if (hd) {
        const x = hd.x0 + TX, dn = p.y > hd.y ? 1 : -1;
        const e = sv("path", {class: "dep-edge" + (on ? " hl" : ""), d: `M${x},${hd.y + dn * BH / 2}V${p.y - dn * R}Q${x},${p.y} ${x + R},${p.y}H${p.x0}`});
        if (on) hot.push(e); else ge.append(e);
      }
      ge.append(sv("text", {class: (hd ? "dep-rel" : "dep-root") + " halo" + (on && hd ? " hl" : ""), x: p.x0 + p.w + 6, y: p.y + 3.5}, p.lab));
    });
    ge.append(...hot);
  } else {
    const LV = gloss ? 84 : 70, TOP = 40, GAP = 8;
    BH = gloss ? 50 : 38; PAD = 16;
    let x = PAD;
    toks.forEach(t => {
      const gl = gloss ? glossShort(t) : "";
      const w = Math.max(tw(t.form, 15, true), tw(t.pos + (t.grc ? " · grc" : ""), 10), gl ? tw(gl, 10) : 0, 22) + 16;
      pos.set(t.id, {x: x + w / 2, y: TOP + depth.get(t.id) * LV + BH / 2, w, gl});
      x += w + GAP;
    });
    W = x - GAP + PAD; Hh = TOP + maxD * LV + BH + PAD + 6;
    k = DEP.k = DEP.fit && avail > 0 ? Math.max(0.35, Math.min(1, avail / W)) : DEP.zoom;
    toks.forEach(t => {
      const p = pos.get(t.id), hd = inSet.has(t.head) ? pos.get(t.head) : null, on = t.id === sel;
      if (hd) {
        const y0 = hd.y + BH / 2, y1 = p.y - BH / 2 - 14, my = (y0 + y1) / 2;
        ge.append(sv("path", {class: "dep-edge" + (on ? " hl" : ""), d: `M${hd.x},${y0}C${hd.x},${my} ${p.x},${my} ${p.x},${y1}L${p.x},${p.y - BH / 2}`}));
        ge.append(sv("text", {class: "dep-rel halo" + (on ? " hl" : ""), x: p.x, y: p.y - BH / 2 - 4, "text-anchor": "middle"}, t.rel));
      } else {
        ge.append(sv("path", {class: "dep-edge" + (on ? " hl" : ""), d: `M${p.x},${p.y - BH / 2 - 14}L${p.x},${p.y - BH / 2}`}));
        ge.append(sv("text", {class: "dep-root halo", x: p.x, y: p.y - BH / 2 - 17, "text-anchor": "middle"}, only && t.id === DEP.sub ? t.rel : "root"));
      }
    });
  }
  const svg = sv("svg", {viewBox: `0 0 ${W} ${Hh}`, width: (W * k).toFixed(0), height: (Hh * k).toFixed(0), role: "tree",
    "aria-label": L3(`文 ${s.n} の係り受けの木（${toks.length} 形態素）`, `Dependency tree of sentence ${s.n} (${toks.length} morphemes)`, `Arbre de dépendances de la phrase ${s.n} (${toks.length} morphèmes)`)});
  svg.append(ge, gn);
  toks.forEach(t => {
    const p = pos.get(t.id);
    const cls = "node dep-node" + (t.id === sel ? " sel" : "") + (subSel && subSel.has(t.id) && t.id !== sel ? " sub" : "")
      + (DEP.hl.indexOf(t.id) >= 0 || hitFn && hitFn(t) ? " hit" : "");
    const g = sv("g", {class: cls, "data-id": t.id, role: "treeitem", tabindex: t.id === (sel || DEP.focus || toks[0].id) ? 0 : -1,
      "aria-level": depth.get(t.id) + 1, "aria-selected": t.id === sel ? "true" : "false",
      "aria-label": t.form + "、" + (t.lemma || "") + "、" + t.pos + "、" + udName(t.rel), transform: vert ? `translate(${p.x0},${p.y})` : `translate(${p.x},${p.y})`});
    if (vert) {
      // 行全体を押せるように（指で押しやすく）。枠は左端から、語形の右に品詞、語義は 2 行目
      g.append(sv("rect", {class: "row", x: PAD - p.x0, y: -ROW / 2, width: W - 2 * PAD, height: ROW}));
      g.append(sv("rect", {class: "box", x: 0, y: -BH / 2, width: p.w, height: BH, rx: 7}));
      g.append(sv("text", {class: "form cop", x: 8, y: gloss ? -3 : 5}, t.form));
      g.append(sv("text", {class: "pos", x: 14 + p.fw, y: gloss ? -3 : 5}, p.pt));
      if (gloss && p.gl) g.append(sv("text", {class: "gl", x: 8, y: 13}, p.gl));
      g.append(sv("rect", {class: "ring", x: -3, y: -BH / 2 - 3, width: p.w + 6, height: BH + 6, rx: 9}));
    } else {
      g.append(sv("rect", {class: "box", x: -p.w / 2, y: -BH / 2, width: p.w, height: BH, rx: 7}));
      g.append(sv("text", {class: "form cop", y: gloss ? -9 : -3, "text-anchor": "middle"}, t.form));
      g.append(sv("text", {class: "pos", y: gloss ? 7 : 12, "text-anchor": "middle"}, t.pos + (t.grc ? " · grc" : "")));
      if (gloss && p.gl) g.append(sv("text", {class: "gl", y: 20, "text-anchor": "middle"}, p.gl));
      g.append(sv("rect", {class: "ring", x: -p.w / 2 - 3, y: -BH / 2 - 3, width: p.w + 6, height: BH + 6, rx: 9}));
    }
    gn.append(g);
  });
  box.append(svg);
  svg.addEventListener("click", e => { const g = e.target.closest(".node"); if (g) depSelect(+g.getAttribute("data-id"), false); });
  svg.addEventListener("keydown", depKey);
  svg.addEventListener("mouseover", e => { const g = e.target.closest(".node"); if (g) depTipFor(+g.getAttribute("data-id"), e); });
  svg.addEventListener("mousemove", e => { const g = e.target.closest(".node"); if (g) depTipFor(+g.getAttribute("data-id"), e); else tipHide(); });
  svg.addEventListener("mouseleave", tipHide);
  depText(); depMeta(toks.length); depSide(); depTable();
  if (sel) { const g = svg.querySelector(`.node[data-id="${sel}"]`); if (g && DEP.scrollTo) { g.scrollIntoView({block: "nearest", inline: vert ? "nearest" : "center"}); } }
  DEP.scrollTo = false;
}
function glossShort(t) { const g = glossOf(t.lemma, t.pos); return g.length > 18 ? g.slice(0, 17) + "…" : g; }
function depTipFor(id, e) {
  const t = DEP.sent.byId.get(id);
  if (!t) return;
  tipShow(e.clientX, e.clientY, b => b.append(...tipLine(t.rel + " — " + udName(t.rel), cop(t.form), (t.lemma ? t.lemma + " · " : "") + t.pos + (posName(t.pos) ? "（" + posName(t.pos) + "）" : ""),
    DATA.lex ? glossOf(t.lemma, t.pos) : "")));
}
function depSelect(id, fromKey) {
  DEP.sel = DEP.sel === id && !fromKey ? 0 : id;
  DEP.focus = id;
  DEP.scrollTo = !!fromKey;
  depRender();
  writeUrl();
  const g = $(`#depBox .node[data-id="${id}"]`);
  if (g) { g.focus({preventScroll: !fromKey}); if (DEP.sel) keepAbove(g); }
}
/* 画面の下のカードを閉じる（形態素の選択を外す） */
function depClose(back) {
  const id = DEP.sel;
  DEP.sel = 0;
  depRender(); writeUrl();
  const g = back && id && $(`#depBox .node[data-id="${id}"]`);
  if (g) g.focus({preventScroll: true});
}
function depKey(e) {
  // 動くのは図に出ている形態素の間だけ（〈この語から下だけを表示〉のときも）。横: ←→ 語順、↑ 係り先、↓ 係る語。縦: ↑↓ 語順、← 係り先、→ 係る語
  const s = DEP.sent, toks = DEP.shown || s.toks, v = DEP.vert;
  const cur = +(document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute("data-id")) || DEP.sel || toks[0].id;
  const t = s.byId.get(cur), i = Math.max(0, toks.indexOf(t));
  let to = null;
  if (e.key === (v ? "ArrowDown" : "ArrowRight")) to = toks[i + 1];
  else if (e.key === (v ? "ArrowUp" : "ArrowLeft")) to = toks[i - 1];
  else if (e.key === (v ? "ArrowLeft" : "ArrowUp")) to = toks.find(x => x.id === t.head);
  else if (e.key === (v ? "ArrowRight" : "ArrowDown")) to = toks.find(x => x.head === t.id);
  else if (e.key === "Home") to = toks[0];
  else if (e.key === "End") to = toks[toks.length - 1];
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); depSelect(cur, true); return; }
  else return;
  e.preventDefault();
  if (!to) return;
  DEP.focus = to.id;
  const svg = $("#depBox svg");
  svg.querySelectorAll(".node").forEach(g => { g.tabIndex = +g.getAttribute("data-id") === to.id ? 0 : -1; });
  const g = svg.querySelector(`.node[data-id="${to.id}"]`);
  if (g) { g.focus({preventScroll: true}); g.scrollIntoView({block: "nearest", inline: "nearest"}); depTipFor(to.id, (r => ({clientX: r.left + r.width / 2, clientY: r.bottom}))(g.getBoundingClientRect())); }
}
function depText() {
  const s = DEP.sent, el = clear($("#depText"));
  const hitFn = DEP.q && DEP.hitFn ? DEP.hitFn : null;
  s.groups.forEach(g => {
    const bg = h("span", {class: "bg"});
    g.forEach(t => bg.append(h("span", {class: "m" + (t.id === DEP.sel ? " sel" : "") + (DEP.hl.indexOf(t.id) >= 0 || hitFn && hitFn(t) ? " hit" : ""),
      "data-id": t.id, title: (t.lemma || t.form) + " · " + t.pos, onclick: () => depSelect(t.id, true)}, t.form)));
    el.append(bg, " ");
  });
}
function depMeta(n) {
  const s = DEP.sent, d = DEP.doc, el = clear($("#depMeta"));
  const reader = d.reader + (s.tei ? "#seg-" + encodeURIComponent(s.tei) : "");
  el.append(h("span", null, shortSig(d.siglum) + " " + tl(d.title)),
    h("span", null, L3(`文 ${s.n}・${fmt(s.toks.length)} 形態素・${fmt(s.groups.length)} 語群`, `Sentence ${s.n} · ${fmt(s.toks.length)} morphemes · ${fmt(s.groups.length)} bound groups`, `Phrase ${s.n} · ${fmt(s.toks.length)} morphèmes · ${fmt(s.groups.length)} groupes liés`)),
    A(reader, L3("本文ビュワーでこの箇所を見る", "Open this passage in the text reader", "Ouvrir ce passage dans le lecteur")),
    A(d.conllu, "CoNLL-U"));
  if (DEP.sub) el.append(linkBtn(L3("文全体を表示", "Show the whole sentence", "Afficher toute la phrase"), () => { DEP.sub = 0; depRender(); }));
  if (s.toks.length > 150 && !DEP.sub) el.append(h("span", null, DEP.vert
    ? L3("長い文です。形態素を選んで〈この語から下だけを表示〉を押すと、その部分だけを見られます。", "A long sentence: select a morpheme and use “Show only this subtree” to see just that part.", "Phrase longue : choisissez un morphème puis « N’afficher que ce sous-arbre » pour n’en voir qu’une partie.")
    : L3("長い文です。図は横にスクロールでき、〈全体を表示〉か − で縮小できます。", "A long sentence: scroll the tree sideways, or shrink it with “Fit” or −.", "Phrase longue : faites défiler l’arbre, ou réduisez-le avec « Tout voir » ou −.")));
}
function depSide() {
  const side = clear($("#depSide"));
  const s = DEP.sent, t = DEP.sel && s.byId.get(DEP.sel);
  depSideFill(side, s, t);
  sheet(side, !!t, depClose);
}
function depSideFill(side, s, t) {
  if (!t) {
    const roots = s.toks.filter(x => x.head === 0);
    side.append(h("h3", null, L3(`文 ${s.n}`, `Sentence ${s.n}`, `Phrase ${s.n}`)),
      dl([[T3(TX.morphemes), fmt(s.toks.length)], [L3("語群", "Bound groups", "Groupes liés"), fmt(s.groups.length)],
        [L3("根", "Root", "Racine"), h("span", null, roots.map((r, i) => [i ? "、" : "", linkBtn(cop(r.form), () => depSelect(r.id, true))]))],
        [L3("TEI のセグメント", "TEI segment", "Segment TEI"), s.tei || "—"]]),
      h("p", {class: "sub"}, (([a, b]) => L3(`形態素を押すと、ここに品詞・レンマ・語義が出ます。矢印キーで移れます（${a} 係り先、${b} 係る語）。`, `Click a morpheme to see its part of speech, lemma and sense here. Arrow keys move between morphemes (${a} head, ${b} dependent).`, `Cliquez sur un morphème pour voir sa catégorie, son lemme et son sens ici. Les flèches déplacent (${a} tête, ${b} dépendant).`))(DEP.vert ? ["←", "→"] : ["↑", "↓"])));
    return;
  }
  const head = s.byId.get(t.head), deps = s.toks.filter(x => x.head === t.id);
  const grp = s.groups.find(g => g.indexOf(t) >= 0) || [t];
  const lx = lexOf(t.lemma, t.pos);
  side.append(h("h3", null, cop(t.form)),
    dl([[L3("レンマ", "Lemma", "Lemme"), t.lemma ? cop(t.lemma) : "—"],
      [L3("品詞", "Part of speech", "Catégorie"), t.pos + (posName(t.pos) ? " — " + posName(t.pos) : "") + (t.xpos && t.xpos !== t.pos ? " (CoNLL-U: " + t.xpos + ")" : "")],
      [L3("関係", "Relation", "Relation"), t.rel + " — " + udName(t.rel)],
      [L3("係り先", "Head", "Tête"), head ? linkBtn(cop(head.form), () => depSelect(head.id, true)) : L3("（文の根）", "(root of the sentence)", "(racine de la phrase)")],
      [L3("係る語", "Dependents", "Dépendants"), deps.length ? h("span", null, deps.map((d, i) => [i ? "、" : "", linkBtn(cop(d.form), () => depSelect(d.id, true)), h("span", {class: "sub"}, " " + d.rel)])) : "—"],
      [L3("語群", "Bound group", "Groupe lié"), cop(grp.map(x => x.form).join(""))],
      [L3("借用語", "Loanword", "Emprunt"), t.grc ? L3("ギリシア語から", "from Greek", "du grec") : ""],
      [L3("語義", "Sense", "Sens"), DATA.lex ? (glossOf(t.lemma, t.pos, true) || "—") : L3("（読み込み中）", "(loading)", "(chargement)")]]),
    links(lx && lx.id ? A(lexiconHref(lx.id), T3(TX.inLexicon)) : null, t.lemma ? A(searchHref(t.lemma), T3(TX.searchEx)) : null,
      t.lemma ? linkBtn(T3(TX.inLex), () => go("lex", {lemma: t.lemma})) : null,
      deps.length ? linkBtn(L3("この語から下だけを表示", "Show only this subtree", "N’afficher que ce sous-arbre"), () => { DEP.sub = t.id; depRender(); }) : null));
  if (!DATA.lex) loadLex().then(() => { if (DEP.sent === s && DEP.sel === t.id) depSide(); });
}
function depTable() {
  const s = DEP.sent, w = clear($("#depTable .gp-tw"));
  w.append(h("table", null, h("thead", null, h("tr", null, ["#", L3("語形", "Form", "Forme"), L3("レンマ", "Lemma", "Lemme"), L3("品詞", "POS", "Cat."),
    L3("係り先", "Head", "Tête"), L3("関係", "Relation", "Relation"), L3("語義", "Sense", "Sens")].map(x => h("th", null, x)))),
    h("tbody", null, s.toks.map(t => h("tr", null, h("td", {class: "num"}, t.id), h("td", {class: "cop"}, t.form), h("td", {class: "cop"}, t.lemma),
      h("td", null, t.pos), h("td", {class: "num"}, t.head || "0"), h("td", null, t.rel), h("td", null, DATA.lex ? glossOf(t.lemma, t.pos) : ""))))));
}

/* ============================================================
   ④ レンマのつながり
   ============================================================ */
const LX = {data: null, center: null, trail: [], classes: new Set(RCLS.filter(c => c.on).map(c => c.id)), wired: false};
function prepLemma(j) {
  const lemmas = j.lemmas.map((r, i) => ({i, lemma: r[0], pos: r[1], freq: r[2], nd: r[3], key: norm(r[0])}));
  const by = new Map();
  lemmas.forEach(l => { if (!by.has(l.key)) by.set(l.key, l.i); });
  const out = lemmas.map(() => []), inn = lemmas.map(() => []);
  const edges = j.edges.map(r => ({h: r[0], d: r[1], rel: j.rels[r[2]], prep: j.preps[r[3]], n: r[4], nd: r[5], ex: r[6]}));
  edges.forEach(e => { out[e.h].push(e); inn[e.d].push(e); });
  LX.data = {lemmas, by, out, inn, edges, docs: j.docs};
  return LX.data;
}
function showLex(opt) {
  const box = $("#lxBox");
  wireLex();
  if (!LX.data) msg(box, TX.loading);
  Promise.all([loadLemma(), loadPos(), fontsReady()]).then(() => {
    const want = opt.lemma || (LX.center == null ? Q0.get("lemma") || "ⲛⲟⲩⲧⲉ" : null);
    if (want != null) {
      const i = LX.data.by.get(norm(want));
      if (i != null) lexCenter(i, true);
      else {
        if (LX.center == null) lexCenter(LX.data.by.get(norm("ⲛⲟⲩⲧⲉ")) || 0, true);
        else lexRender();
        $("#lxSugg").textContent = "";
        $("#lxSugg").append(h("span", {class: "gp-empty"}, L3(`「${want}」は、2 回以上の結びつきのあるレンマの中にありません。`, `“${want}” is not among the lemmas with links found at least twice.`, `« ${want} » ne figure pas parmi les lemmes ayant des liens attestés au moins deux fois.`)),
          A(searchHref(want), T3(TX.searchEx)));
      }
    } else lexRender();
    dirty.lex = false;
    loadLex().then(() => { if (VIEW === "lex") { lexRender(); } });
  }).catch(() => msg(box, TX.failed));
}
function wireLex() {
  if (LX.wired) return;
  LX.wired = true;
  const cl = $("#lxClasses");
  RCLS.forEach(c => {
    const cb = h("input", {type: "checkbox", "data-c": c.id});
    cb.checked = LX.classes.has(c.id);
    cb.addEventListener("change", () => { if (cb.checked) LX.classes.add(c.id); else LX.classes.delete(c.id); lexRender(); });
    cl.append(h("label", null, cb, h("span", {"data-l": c.id}, T3(c.name))));
  });
  $("#lxTop").addEventListener("change", lexRender);
  $("#lxMin").addEventListener("change", lexRender);
  const q = $("#lxQ");
  let timer = 0;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => lexSuggest(q.value), 150); });
  q.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); const first = $("#lxSugg button"); if (first) first.click(); }
    if (e.key === "Escape") { q.value = ""; lexSuggest(""); }
  });
}
function lexSuggest(v) {
  const el = clear($("#lxSugg"));
  const q = norm(v);
  if (!q || !LX.data) return;
  const L = LX.data.lemmas, seen = new Set(), out = [];
  const push = l => { if (!seen.has(l.i) && out.length < 14) { seen.add(l.i); out.push(l); } };
  L.filter(l => l.key === q).forEach(push);
  L.filter(l => l.key.indexOf(q) === 0).forEach(push);
  if (DATA.lex && out.length < 14) {
    L.forEach(l => { if (out.length >= 14 || seen.has(l.i)) return; const e = lexOf(l.lemma, l.pos); if (!e) return;
      const s = [].concat(e.sense.ja, e.sense.en, e.sense.fr).map(norm); if (s.some(x => x.indexOf(q) >= 0)) push(l); });
  }
  L.filter(l => l.key.indexOf(q) > 0).forEach(push);
  if (!out.length) { el.append(h("span", {class: "gp-empty"}, L3("見つかりません", "Not found", "Introuvable"))); return; }
  out.forEach(l => el.append(h("button", {type: "button", class: "gp-link", role: "listitem", onclick: () => { lexCenter(l.i); $("#lxQ").value = ""; clear($("#lxSugg")); }},
    cop(l.lemma), " ", h("span", {class: "sub"}, [glossOf(l.lemma, l.pos), l.pos, fmt(l.freq)].filter(Boolean).join(" · ")))));
}
function lexCenter(i, init) {
  if (i == null) return;
  LX.center = i;
  const tr = LX.trail.filter(x => x !== i);
  tr.push(i);
  LX.trail = tr.slice(-8);
  lexRender();
  if (!init) writeUrl();
  else writeUrl();
}
/* 中央の語の結びつきを、向き（head＝中央の語が係る先、dep＝中央の語に係る語）・組・相手のレンマごとにまとめる */
function lexGroups() {
  const D = LX.data, c = LX.center, min = parseInt($("#lxMin").value, 10) || 2;
  const groups = {head: new Map(), dep: new Map()};
  const add = (dir, other, e) => {
    const ci = RCLS_OF.has(e.rel) ? RCLS_OF.get(e.rel) : -1;
    if (ci < 0 || e.n < min) return;
    const k = ci + ":" + other, m = groups[dir];
    if (!m.has(k)) m.set(k, {dir, ci, other, n: 0, nd: 0, edges: []});
    const g = m.get(k);
    g.n += e.n; g.nd = Math.max(g.nd, e.nd); g.edges.push(e);
  };
  D.out[c].forEach(e => add("dep", e.d, e));
  D.inn[c].forEach(e => add("head", e.h, e));
  return {head: [...groups.head.values()], dep: [...groups.dep.values()]};
}
function lexRender() {
  const D = LX.data;
  if (!D || LX.center == null) return;
  const box = clear($("#lxBox"));
  $("#lxClasses").querySelectorAll("[data-l]").forEach(s => { s.textContent = T3(RCLS.find(c => c.id === s.getAttribute("data-l")).name); });
  const all = lexGroups();
  const top = parseInt($("#lxTop").value, 10) || 12;
  const pick = list => list.filter(g => LX.classes.has(RCLS[g.ci].id)).sort((a, b) => b.n - a.n).slice(0, top).sort((a, b) => a.ci - b.ci || b.n - a.n);
  const sides = {head: pick(all.head), dep: pick(all.dep)};
  const shown = sides.head.concat(sides.dep);
  const maxN = Math.max(1, ...shown.map(g => g.n));
  /* 両側とも、語を縦に等間隔で並べ（関係の種類の変わり目は少し空ける）、横の位置は楕円に沿わせる。
     行の高さを決めておくので、語の名前と語義の 2 行が隣の語と重ならない。多いときは語義を省いて 1 行にする */
  const nMax = Math.max(sides.head.length, sides.dep.length, 1);
  const two = nMax <= 14;
  const ROWH = two ? 40 : 21, GAP = Math.round(ROWH * 0.6);
  const ext = list => list.length ? (list.length - 1) * ROWH + (new Set(list.map(g => g.ci)).size - 1) * GAP : 0;
  const span = Math.max(ext(sides.head), ext(sides.dep), 400);
  const Rx = 205, Ry = span / 2 / 0.92, R = Rx;
  const W = 780, cx = W / 2, cy = 70 + span / 2, Hh = Math.max(560, Math.round(cy + span / 2 + 52));
  const center = D.lemmas[LX.center];
  const cw = Math.max(46, tw(center.lemma, 19, true) / 2 + 16);
  const cg = DATA.lex ? glossOf(center.lemma, center.pos) : "";
  const cgText = (cg ? fitText(cg, 10.5, 220) + " · " : "") + center.pos + " · " + fmt(center.freq);
  const cgW = tw(cgText, 10.5) / 2 + 6;
  /* 区切りの名前が中央の楕円とその下の 1 行に重なるなら、外へずらす */
  const OBST = [[cx - cw - 6, cx + cw + 6, cy - 36, cy + 36], [cx - cgW, cx + cgW, cy + 34, cy + 56]];
  const tall = Hh > 640;   // 語が多くて縦に長いときは、縮めて小さくせず、枠のほうを縦に伸ばす
  const narrow = box.clientWidth < 600;   // 狭い画面では幅 620px で描いて横にスクロールする（字が小さくなりすぎないように）
  box.classList.toggle("fixed", !tall && !narrow);
  const svg = sv("svg", {viewBox: `0 0 ${W} ${Hh}`, width: "100%", height: tall || narrow ? null : "100%",
    style: narrow ? "min-width:620px; height:auto" : tall ? "height:auto" : null, role: "img",
    "aria-label": L3("レンマのつながりの図。結びつきの一覧は右の欄と下の表で読めます。", "Lemma network. The links are listed in the panel on the right and in the table below.", "Réseau des lemmes. Les liens sont listés dans le panneau de droite et dans le tableau ci-dessous.")});
  const defs = sv("defs");
  svg.append(defs);
  const marks = new Map();   // 矢じりは線の太さに合わせて少しだけ大きくする（太さの 7 倍にはしない）
  const zOf = w => 7 + 1.6 * Math.round(w * 2) / 2;   // 矢じりの大きさ。線はその根元で終わり、先は 0.9 倍だけ先に出る
  const arrow = (dir, w) => {
    const k = dir + "-" + Math.round(w * 2);
    if (!marks.has(k)) {
      const z = zOf(w).toFixed(1);
      defs.append(sv("marker", {id: "lxArrow-" + k, viewBox: "0 0 10 10", refX: 0, refY: 5, markerWidth: z, markerHeight: z, markerUnits: "userSpaceOnUse", orient: "auto"},
        sv("path", {d: "M0,1L9,5L0,9Z", fill: dir === "head" ? "var(--g2)" : "var(--g1)"})));
      marks.set(k, "url(#lxArrow-" + k + ")");
    }
    return marks.get(k);
  };
  const gs = sv("g"), ge = sv("g"), gn = sv("g");
  svg.append(gs, ge, gn);
  // 半分ずつ: 右＝中央の語に係る語（dep）、左＝中央の語が係る先（head）
  const place = (list, dir) => {
    const right = dir === "dep", n = list.length;
    if (!n) return;
    const groupsN = new Set(list.map(g => g.ci)).size;
    const step = n > 1 ? Math.min(two ? 64 : 36, (span - (groupsN - 1) * GAP) / (n - 1)) : 0;
    let y = cy - ((n - 1) * step + (groupsN - 1) * GAP) / 2, prev = null;
    const sectors = new Map();
    list.forEach(g => {   // 上から下へ（左右とも、関係の種類の順）
      if (prev != null && g.ci !== prev) y += GAP;
      const t = (y - cy) / Ry, dx = Rx * Math.sqrt(Math.max(0, 1 - t * t));
      g.x = right ? cx + dx : cx - dx; g.y = y;
      let a = Math.atan2(g.y - cy, g.x - cx) * 180 / Math.PI;
      if (!right && a < 0) a += 360;
      const sc = sectors.get(g.ci);
      if (!sc) sectors.set(g.ci, [a, a]); else { sc[0] = Math.min(sc[0], a); sc[1] = Math.max(sc[1], a); }
      prev = g.ci; y += step;
    });
    sectors.forEach(([s0, s1], ci) => {
      const rr = R - 50, A0 = (s0 - 3) * Math.PI / 180, A1 = (s1 + 3) * Math.PI / 180;
      const p0 = [cx + rr * Math.cos(A0), cy + rr * Math.sin(A0)], p1 = [cx + rr * Math.cos(A1), cy + rr * Math.sin(A1)];
      gs.append(sv("path", {class: "lx-sector", d: `M${p0[0]},${p0[1]}A${rr},${rr} 0 0 1 ${p1[0]},${p1[1]}`}));
      const label = right ? T3(RCLS[ci].name) : T3(RCLS[ci].as), w = tw(label, 11);
      const am = (A0 + A1) / 2, rl = rr - 12, ly = cy + rl * Math.sin(am);
      let lx = cx + rl * Math.cos(am);   // 右は文字の右端、左は左端
      lx = right ? Math.max(lx, cx + 8 + w) : Math.min(lx, cx - 8 - w);   // 真ん中の縦の線を越えて反対側に入らないように
      OBST.forEach(([x0, x1, y0, y1]) => {
        const a = right ? lx - w : lx, b = right ? lx : lx + w;
        if (ly + 7 < y0 || ly - 7 > y1 || b < x0 || a > x1) return;
        lx = right ? x1 + 4 + w : x0 - 4 - w;
      });
      gs.append(sv("text", {class: "lx-slbl halo", x: lx.toFixed(1), y: ly.toFixed(1), "text-anchor": right ? "end" : "start", dy: "0.35em"}, label));
    });
  };
  place(sides.head, "head");
  place(sides.dep, "dep");
  gs.append(sv("text", {class: "lx-half", x: 24, y: 26}, "← " + L3("この語が係る先", "Words it depends on", "Mots dont il dépend")));
  gs.append(sv("text", {class: "lx-half", x: W - 24, y: 26, "text-anchor": "end"}, L3("この語に係る語", "Words depending on it", "Mots qui en dépendent") + " →"));
  const f1 = v => v.toFixed(1);
  shown.forEach(g => {
    const w = 1 + 6 * Math.sqrt(g.n / maxN);
    g.r = 4 + 9 * Math.sqrt(g.n / maxN);
    const mx = (cx + g.x) / 2, my = (cy + g.y) / 2 - (g.y - cy) * 0.08;
    let d;
    const A = 0.9 * zOf(w);
    if (g.dir === "dep") {   // 中央 → 語: 矢じりの先を語の点の縁で止める
      const ux = g.x - mx, uy = g.y - my, l = Math.hypot(ux, uy) || 1, t = g.r + 1.5 + A;
      d = `M${cx},${cy}Q${f1(mx)},${f1(my)} ${f1(g.x - ux / l * t)},${f1(g.y - uy / l * t)}`;
    } else {                 // 語 → 中央: 矢じりの先を中央の楕円の縁で止める
      const ux = mx - cx, uy = my - cy, l = Math.hypot(ux, uy) || 1;
      const t = Math.min(1 / Math.hypot(ux / l / (cw + 3), uy / l / 33) + A, l * 0.8);
      d = `M${f1(g.x)},${f1(g.y)}Q${f1(mx)},${f1(my)} ${f1(cx + ux / l * t)},${f1(cy + uy / l * t)}`;
    }
    g.edgeEl = sv("path", {class: "lx-edge d-" + g.dir, d, "stroke-width": w.toFixed(2), "marker-end": arrow(g.dir, w)});
    ge.append(g.edgeEl);
  });
  shown.forEach(g => {
    const o = D.lemmas[g.other], right = g.dir === "dep";
    const r = g.r;
    const el = sv("g", {class: "node", "data-i": g.other, transform: `translate(${g.x.toFixed(1)},${g.y.toFixed(1)})`});
    el.append(sv("circle", {class: "hit", r: Math.max(14, r + 6)}));
    el.append(sv("circle", {class: "lx-n d-" + g.dir, r}));
    el.append(sv("circle", {class: "ring", r: r + 4}));
    const gl = DATA.lex ? glossOf(o.lemma, o.pos) : "";
    if (two) {
      el.append(sv("text", {class: "lx-lemma cop halo", x: right ? r + 6 : -(r + 6), dy: "0.1em", "text-anchor": right ? "start" : "end"}, o.lemma));
      el.append(sv("text", {class: "lx-gl halo", x: right ? r + 6 : -(r + 6), dy: "1.45em", "text-anchor": right ? "start" : "end"},
        (gl ? fitText(gl, 10.5, 128) + " · " : "") + fmt(g.n)));
    } else {   // 1 行: 語の名前と回数（語義は指したとき・右の欄に出す）
      el.append(sv("text", {class: "lx-lemma cop halo", x: right ? r + 6 : -(r + 6), dy: "0.35em", "text-anchor": right ? "start" : "end"},
        o.lemma, sv("tspan", {class: "lx-gl"}, " · " + fmt(g.n))));
    }
    g.el = el;
    gn.append(el);
  });
  const ce = sv("g", {transform: `translate(${cx},${cy})`});
  ce.append(sv("ellipse", {class: "lx-c", rx: cw, ry: 30}));
  ce.append(sv("text", {class: "cop", "text-anchor": "middle", dy: "0.1em", style: "font-size:19px"}, center.lemma));
  ce.append(sv("text", {class: "lx-gl halo", "text-anchor": "middle", y: 46}, cgText));
  gn.append(ce);
  box.append(svg);
  if (narrow) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
  if (!shown.length) box.append(h("div", {class: "gp-msg"}, L3("この条件で表示できる結びつきはありません（回数や関係の種類を変えてみてください）。", "No links to show with these settings (try another count or kind of relation).", "Aucun lien à afficher avec ces réglages (essayez une autre fréquence ou un autre type de relation).")));
  svg.addEventListener("click", e => { const g = e.target.closest(".node"); if (g) lexCenter(+g.getAttribute("data-i")); });
  svg.addEventListener("mousemove", e => {
    const g = e.target.closest(".node");
    shown.forEach(x => x.edgeEl.classList.toggle("hl", !!g && +g.getAttribute("data-i") === x.other));
    if (!g) { tipHide(); return; }
    const list = shown.filter(x => x.other === +g.getAttribute("data-i"));
    tipShow(e.clientX, e.clientY, b => list.forEach((x, k) => { if (k) b.append(h("br")); b.append(...lexTipLines(x)); }));
  });
  svg.addEventListener("mouseleave", () => { tipHide(); shown.forEach(x => x.edgeEl.classList.remove("hl")); });
  lexCrumbs(); lexSide(all); lexTable(all); lexLegend();
}
function relText(e) { return e.rel + (e.prep ? " (" + e.prep + ")" : ""); }
function lexTipLines(g) {
  const D = LX.data, c = D.lemmas[LX.center], o = D.lemmas[g.other];
  const arrow = g.dir === "dep" ? c.lemma + " → " + o.lemma : o.lemma + " → " + c.lemma;
  return tipLine(times(g.n) + L3(`・${g.nd} 文書まで`, ` · up to ${g.nd} texts`, ` · jusqu’à ${g.nd} textes`), cop(arrow), g.edges.map(relText).join(", "),
    DATA.lex ? glossOf(o.lemma, o.pos) : "");
}
function lexCrumbs() {
  const el = clear($("#lxCrumbs")), D = LX.data;
  if (LX.trail.length < 2) return;
  el.append(h("span", null, L3("たどった語:", "Visited:", "Visités :")));
  LX.trail.forEach((i, k) => {
    if (k) el.append(h("span", {"aria-hidden": "true"}, "›"));
    el.append(i === LX.center ? h("b", null, cop(D.lemmas[i].lemma)) : linkBtn(cop(D.lemmas[i].lemma), () => lexCenter(i)));
  });
}
function exampleButtons(e) {
  const D = LX.data;
  return h("span", {class: "ex"}, e.ex.map((x, k) => {
    const key = D.docs[x[0]], d = G.doc.get(key);
    return h("button", {type: "button", title: (d ? shortSig(d.siglum) + " " + tl(d.title) : key) + L3(` 文 ${x[1]}`, `, sentence ${x[1]}`, `, phrase ${x[1]}`),
      "aria-label": L3(`例 ${k + 1}: `, `Example ${k + 1}: `, `Exemple ${k + 1} : `) + (d ? shortSig(d.siglum) : key) + " " + x[1],
      onclick: () => go("dep", {doc: key, s: x[1], w: x[3], hl: [x[2], x[3]]})}, (d ? shortSig(d.siglum) : key) + ":" + x[1]);
  }));
}
function lexSide(all) {
  const side = clear($("#lxSide")), D = LX.data, c = D.lemmas[LX.center];
  const lx = lexOf(c.lemma, c.pos);
  side.append(h("h3", null, cop(c.lemma)),
    DATA.lex ? h("p", null, glossOf(c.lemma, c.pos, true) || h("span", {class: "gp-empty"}, L3("辞書に語義がありません", "No sense in the lexicon", "Pas de sens dans le lexique"))) : null,
    dl([[L3("品詞", "Part of speech", "Catégorie"), c.pos + (posName(c.pos) ? " — " + posName(c.pos) : "")],
      [L3("出現", "Occurrences", "Occurrences"), L3(`${fmt(c.freq)} 回・${c.nd} 文書`, `${fmt(c.freq)} in ${c.nd} texts`, `${fmt(c.freq)} dans ${c.nd} textes`)]]),
    links(lx && lx.id ? A(lexiconHref(lx.id), T3(TX.inLexicon)) : null, A(searchHref(c.lemma), T3(TX.searchEx))));
  [["dep", L3("この語に係る語", "Words depending on it", "Mots qui en dépendent")], ["head", L3("この語が係る先", "Words it depends on", "Mots dont il dépend")]].forEach(([dir, title]) => {
    const list = all[dir].filter(g => LX.classes.has(RCLS[g.ci].id)).sort((a, b) => a.ci - b.ci || b.n - a.n);
    side.append(h("h4", null, title));
    if (!list.length) { side.append(h("p", {class: "gp-empty"}, T3(TX.none))); return; }
    let ci = -1, ul = null;
    list.slice(0, 60).forEach(g => {
      if (g.ci !== ci) { ci = g.ci; side.append(h("p", {class: "sub"}, dir === "dep" ? T3(RCLS[ci].name) : T3(RCLS[ci].as))); ul = h("ul", {class: "gp-rel"}); side.append(ul); }
      const o = D.lemmas[g.other];
      g.edges.slice().sort((a, b) => b.n - a.n).forEach(e => ul.append(h("li", null, linkBtn(cop(o.lemma), () => lexCenter(g.other)),
        h("span", {class: "sub"}, relText(e)), exampleButtons(e), h("span", {class: "n"}, times(e.n)))));
    });
    if (list.length > 60) side.append(h("p", {class: "sub"}, L3(`ほか ${list.length - 60} 語は下の表に`, `${list.length - 60} more in the table below`, `${list.length - 60} autres dans le tableau ci-dessous`)));
  });
}
function lexTable(all) {
  const D = LX.data, w = clear($("#lxTable .gp-tw"));
  const rows = [];
  ["dep", "head"].forEach(dir => all[dir].forEach(g => g.edges.forEach(e => rows.push({dir, g, e}))));
  rows.sort((a, b) => b.e.n - a.e.n);
  const c = D.lemmas[LX.center];
  w.append(h("table", null, h("thead", null, h("tr", null, [L3("係り先", "Head", "Tête"), L3("関係", "Relation", "Relation"), L3("係る語", "Dependent", "Dépendant"),
    L3("回数", "Count", "Nombre"), L3("文書", "Texts", "Textes"), L3("例", "Examples", "Exemples")].map(x => h("th", null, x)))),
    h("tbody", null, rows.map(({dir, g, e}) => {
      const o = D.lemmas[g.other];
      return h("tr", null, h("td", {class: "cop"}, dir === "dep" ? c.lemma : o.lemma), h("td", null, relText(e) + " — " + udName(e.rel)),
        h("td", {class: "cop"}, dir === "dep" ? o.lemma : c.lemma), h("td", {class: "num"}, fmt(e.n)), h("td", {class: "num"}, fmt(e.nd)), h("td", null, exampleButtons(e)));
    }))));
}
function lexLegend() {
  const lg = clear($("#lxLegend"));
  const sw = (...kids) => sv("svg", {viewBox: "-11 -7 22 14", "aria-hidden": "true"}, ...kids);
  lg.append(
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "lx-edge d-dep", "stroke-width": 3})), sw(sv("circle", {r: 5, class: "lx-n d-dep"})),
      L3("右: 中央の語に係る語", "Right: words depending on the central word", "À droite : mots qui dépendent du mot central")),
    h("span", null, sw(sv("line", {x1: -10, y1: 0, x2: 10, y2: 0, class: "lx-edge d-head", "stroke-width": 3})), sw(sv("circle", {r: 5, class: "lx-n d-head"})),
      L3("左: 中央の語が係る先", "Left: words the central word depends on", "À gauche : mots dont dépend le mot central")),
    h("span", {class: "sub"}, L3("線の太さと点の面積＝回数（表示中のいちばん多いものに対して）", "Line width and point area = count (relative to the largest shown)", "Épaisseur et aire = fréquence (par rapport au plus fréquent affiché)")));
}

/* ============================================================
   はじめ
   ============================================================ */
function rerender() {
  Object.keys(dirty).forEach(k => { dirty[k] = true; });
  tipHide();
  if (!DATA.graph) return;
  if (VIEW === "tree") { renderTree(); treeSide(); treeTable(); treeLegend(); }
  else if (VIEW === "kg") { kgRender(); kgSide(); kgTable(); kgLegend(); kgOptions(); }
  else if (VIEW === "dep") { depOptions(); if (DEP.sent) { depRender(); depFind(DEP.q, false, true); } }
  else if (VIEW === "lex") { lexRender(); }
}
document.addEventListener("nhc:lang", rerender);
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  tipHide();
  // 画面の下のカードを閉じる（文字を打つ欄の中の Esc は、その欄に任せる）
  const side = $("#view-" + VIEW + " .gp-side.sheet"), a = document.activeElement;
  if (!side || !side.gpClose || !NARROW.matches || a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
  e.preventDefault();
  side.gpClose(!!a && (side.contains(a) || !!(a.closest && a.closest(".gp-canvas"))));
});
window.addEventListener("scroll", tipHide, {passive: true});
let rz = 0;
window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (VIEW === "kg" && KG.vis) kgFit(); else if (VIEW === "tree" && TREE.root) renderTree(); else if (VIEW === "lex" && LX.data && LX.center != null) lexRender(); else if (VIEW === "dep" && DEP.sent && $("#depBox").clientWidth !== DEP.bw && (DEP.vert || DEP.fit || depVertical($("#depBox")))) depRender(); }, 200); });
/* 印刷では、畳んだ〈見方と操作〉も開いて刷り、刷ったあとで元に戻す */
addEventListener("beforeprint", () => document.querySelectorAll(".gp-intro:not([open])").forEach(d => { d.open = true; d.dataset.printOpen = "1"; }));
addEventListener("afterprint", () => document.querySelectorAll(".gp-intro[data-print-open]").forEach(d => { d.open = false; delete d.dataset.printOpen; }));

initTabs();
setView(VIEW, {});
loadGraph().then(() => {
  indexGraph();
  setView(VIEW, {sel: Q0.get("sel") || undefined, node: Q0.get("node") || undefined});
}).catch(() => VIEWS.forEach(v => msg($("#" + {tree: "treeBox", kg: "kgBox", dep: "depBox", lex: "lxBox"}[v]), TX.failed)));
})();
