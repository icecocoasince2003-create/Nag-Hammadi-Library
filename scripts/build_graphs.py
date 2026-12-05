#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_graphs.py — グラフのページ（graph.html）が読むデータを書き出す

  data/graph.json        写本の木と知識グラフ（写本・文書・作品・人名など）、係り受けの木で選べる文書の一覧
  data/lemma_graph.json  レンマのつながり（全文テキストの係り受け解析を、内容語のレンマどうしの結びつきとして数えたもの）

scripts/build_site.py が、ほかの生成ファイルと一緒に書き出す（build_site.py --check も、この 2 つが最新かを調べる）。
このスクリプトを直接実行すると、build_site.py をそのまま実行する（生成ファイルをすべて作り直す。--check も渡せる）。

データの出どころ（ここで新しく決めた中身は、下の WORKS と STUDY だけ）:
  写本と文書の並び・題名・状態  build_site.py の CODICES（HOME の文書一覧と同じ。リンク先も HOME と同じ）
  全文テキストの文書          data/catalog.xml の <bibl type="document" subtype="draft|unannotated">（題名・本文の XML）
  語数・セグメント数・方言     data/fulltext_stats.json（scripts/build_fulltext_stats.py の数え方）
  同じ作品の別の写し          下の WORKS（通用の同定。どれも HOME の題名から分かる組）
  並行箇所                    data/parallels.xml の <linkGrp type="parallel">（文書の組ごとの <link> の数）
  研究で論じられた関連         data/catalog.xml の <relatedItem type="corpus"> のうち、下の STUDY に挙げた組（説明の文はカタログのまま）
  人名・地名など               data/lexicon.xml で品詞が NPROP の項目のうち、全文テキストの係り受け解析のレンマに現れるもの
                               （レンマが見出しと同じ語を数える。品詞は問わない。辞書に固有名詞として載っていない名前は含まない）
  係り受け                    source/nhc_fulltext_split/conllu/*.conllu（Coptic SCRIPTORIUM の NLP による自動解析。人の目で確かめていない）

lemma_graph.json の数え方:
  - 内容語（品詞が N・NPROP・V・VSTAT・VIMP・VBD・ADV・NUM）のレンマどうしの係り受け（係り元 → 係り先）を、
    （係り元のレンマ, 関係, 前置詞, 係り先のレンマ）の組ごとに数える。前置詞は、関係が obl・nmod のとき、係り先に
    case で係る語のレンマ（2 つ以上あれば本文の順に空白でつなぐ）。
  - 機能語どうしの関係（case・det・aux・mark・cop・cc など）と、goeswith・reparandum・dep などは数えない（下の RELS に無いもの）。
  - 2 回以上現れた組だけを書く（1 回だけの組は解析の誤りも多いので省く）。組ごとに、例として本文の位置を 3 つまで
    （なるべく別の文書から）書く: [文書の番号, 文の番号（CoNLL-U の sent_id の末尾の数）, 係り元の語の番号, 係り先の語の番号]。
  - 品詞はサイトの書き方に読み替える（PPERS・PPERO・PPERI → PPER、UNKNOWN → X、NOUN → N。scripts/coptic_nlp_tei.py の --style site と同じ）。

標準ライブラリだけで動きます（Python 3.9 以上）。
"""
import collections
import json
import os
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
T = "{http://www.tei-c.org/ns/1.0}"
XID = "{http://www.w3.org/XML/1998/namespace}id"
XLANG = "{http://www.w3.org/XML/1998/namespace}lang"
OUT_GRAPH = os.path.join("data", "graph.json")
OUT_LEMMA = os.path.join("data", "lemma_graph.json")
CONLLU_DIR = "source/nhc_fulltext_split/conllu"
LANGS = ("ja", "en", "fr")

# 同じ作品の別の写し（ナグ・ハマディ写本の中にあるものだけ）。キーは CODICES の「写本-番号」。作品名は HOME の題名から。
WORKS = [
    ("apocryphon-of-john", {"ja": "ヨハネのアポクリュフォン", "en": "The Apocryphon of John", "fr": "Livre des secrets de Jean"},
     ["II-1", "III-1", "IV-1"]),
    ("gospel-of-the-egyptians", {"ja": "エジプト人の福音書", "en": "The Gospel of the Egyptians", "fr": "Évangile des Égyptiens"},
     ["III-2", "IV-2"]),
    ("eugnostos", {"ja": "エウグノストス", "en": "Eugnostos", "fr": "Eugnoste"},
     ["III-3", "V-1"]),
    ("origin-of-the-world", {"ja": "世界の起源について", "en": "On the Origin of the World", "fr": "Écrit sans titre (L'Origine du monde)"},
     ["II-5", "XIII-2"]),
    ("gospel-of-truth", {"ja": "真理の福音", "en": "The Gospel of Truth", "fr": "Évangile de la Vérité"},
     ["I-3", "XII-2"]),
]
# 研究で論じられた関連として結ぶ、カタログの <relatedItem type="corpus">（元の文書の id, 先の文書の id）。
# ほかの <relatedItem type="corpus"> は、サイトの中の案内（姉妹文書・次の比較対象）か、並行箇所と同じ組なので結ばない。
STUDY = [("eugnostos", "II-5")]

# 係り受け: サイトの品詞への読み替え（scripts/coptic_nlp_tei.py の SITE_POS と同じ）と、数える内容語の品詞
SITE_POS = {"PPERS": "PPER", "PPERO": "PPER", "PPERI": "PPER", "UNKNOWN": "X", "NOUN": "N"}
CONTENT = {"N", "NPROP", "V", "VSTAT", "VIMP", "VBD", "ADV", "NUM"}
# 数える関係（UD）。並びは graph.html の関係の一覧の順
RELS = ["nsubj", "csubj", "obj", "iobj", "obl", "obl:unmarked", "nmod", "nmod:unmarked", "nmod:poss", "amod",
        "nummod", "acl", "acl:relcl", "flat", "compound", "advmod", "conj", "appos",
        "xcomp", "ccomp", "advcl", "parataxis", "dislocated", "vocative"]
WITH_PREP = ("obl", "nmod")
MIN_EDGE = 2          # この回数以上の組だけを書く
EXAMPLES = 3          # 組ごとに書く例の数


def site_pos(xpos):
    if "_" in xpos:
        return "X"
    return SITE_POS.get(xpos, xpos)


def key_of_siglum(sig):
    """「NHC III,3」→「III-3」"""
    return sig.replace("NHC", "").strip().replace(",", "-")


# ---------------------------------------------------------------- 入力

def catalog():
    """data/catalog.xml の文書（id・subtype・略号・題名・本文の XML・関連）"""
    out = []
    for b in ET.parse(os.path.join(ROOT, "data", "catalog.xml")).getroot().iter(T + "bibl"):
        if b.get("type") != "document":
            continue
        refs = {r.get("type"): r.get("target") for r in b.findall(T + "ref")}
        title = {t.get(XLANG): (t.text or "").strip() for t in b.findall(T + "title")
                 if t.get(XLANG) in LANGS and t.get("type") != "witness"}
        sig = next((i.text.strip() for i in b.findall(T + "idno") if i.get("type") == "siglum" and i.text), "")
        rel = []
        for ri in b.findall(T + "relatedItem"):
            if ri.get("type") != "corpus":
                continue
            inner = ri.find(T + "bibl")
            target = ri.get("target") or (inner.find(T + "ref").get("target") if inner is not None and inner.find(T + "ref") is not None else "")
            notes = {}
            if inner is not None:
                notes = {n.get(XLANG): " ".join((n.text or "").split()) for n in inner.findall(T + "note") if n.get(XLANG)}
            rel.append({"target": (target or "").lstrip("#").replace("doc-", "", 1), "note": notes})
        out.append({"id": (b.get(XID) or "").replace("doc-", "", 1), "subtype": b.get("subtype") or "", "siglum": sig,
                    "title": title, "xml": refs.get("xml") or "", "reader": refs.get("reader") or "", "related": rel})
    return out


def lexicon_names():
    """data/lexicon.xml の品詞 NPROP の項目: 見出し → {"id": 最初の項目の id, "label": {言語: 語義（最初のもの）}}"""
    names = {}
    for e in ET.parse(os.path.join(ROOT, "data", "lexicon.xml")).getroot().iter(T + "entry"):
        orth = e.find(T + "form/" + T + "orth")
        pos = e.find(T + "gramGrp/" + T + "pos")
        if orth is None or pos is None or (pos.text or "").strip() != "NPROP":
            continue
        lemma = (orth.text or "").strip()
        label = {}
        for cit in e.iter(T + "cit"):
            q = cit.find(T + "quote")
            lang = cit.get(XLANG)
            if lang in LANGS and q is not None and (q.text or "").strip() and lang not in label:
                label[lang] = q.text.strip()
        cur = names.get(lemma)
        if cur is None:
            names[lemma] = {"id": e.get(XID) or "", "label": label}
        elif not cur["label"] and label:           # 同じ見出しが 2 つあれば、語義のある方の名前を使う
            cur["label"] = label
    return names


def read_conllu(path):
    """CoNLL-U の文: [(文の番号, TEI の <s> の id, [語の列…])]。語は [番号, 語形, レンマ, xpos, 係り先, 関係, misc]（複合語の行は除く）"""
    sents, cur = [], None
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if line.startswith("# sent_id = "):
                num = line[12:].rsplit("-", 1)[-1]
                cur = [int(num) if num.isdigit() else len(sents) + 1, "", []]
                sents.append(cur)
                continue
            if line.startswith("# tei_s = ") and cur is not None:
                cur[1] = line[10:].strip()
                continue
            if not line or line.startswith("#"):
                continue
            c = line.split("\t")
            if len(c) < 10 or "-" in c[0] or "." in c[0] or cur is None:
                continue
            cur[2].append([int(c[0]), c[1], c[2], c[4], int(c[6]) if c[6].isdigit() else 0, c[7], c[9]])
    return [tuple(s) for s in sents]


# ---------------------------------------------------------------- data/graph.json

def build_graph(codices, href_for, uncounted, stats, cat=None, parsed=None):
    """codices・href_for・uncounted は build_site.py の CODICES・href_for・UNCOUNTED、stats は data/fulltext_stats.json の中身"""
    cat = cat if cat is not None else catalog()
    parsed = parsed if parsed is not None else parse_corpus(cat)
    by_key = {r["key"]: r for r in stats.get("docs", [])}
    full = [d for d in cat if d["subtype"] in ("draft", "unannotated") and d["xml"]]
    full_keys = {d["id"] for d in full}
    ref_key = {r["key"]: key_of_siglum(r["siglum"]) for r in stats.get("reference", [])}   # eugnostos → III-3 など
    tree_key = lambda cid: ref_key.get(cid, cid)

    # 写本と文書（CODICES の順）。全文テキストで 1 つの文書が分けてある所（XI,2 と XI,2a–2e）は、分けた部分を子にする
    codex_rows, tract_keys = [], set()
    for roman, no, tracts in codices:
        rows = []
        for t in tracts:
            num, ja, en, fr, status = t
            key = "%s-%s" % (roman, num)
            tract_keys.add(key)
            row = {"key": key, "siglum": "NHC %s,%s" % (roman, num), "title": {"ja": ja, "en": en, "fr": fr},
                   "status": status, "href": href_for(roman, num, status)}
            if (roman, num) in uncounted:
                row["counted"] = False
            st = by_key.get(key)
            if st:
                row.update({"tokens": st["w"], "segments": st["s"], "dialect": st["dialect"]})
            parts = [d for d in full if d["id"] != key and d["id"].startswith(key) and d["id"][len(key):].isalpha()]
            if parts:
                row["parts"] = [{"key": d["id"], "siglum": d["siglum"], "title": d["title"], "href": d["reader"],
                                 "tokens": by_key.get(d["id"], {}).get("w", 0)} for d in parts]
            rows.append(row)
        codex_rows.append({"id": roman, "n": no, "tractates": rows})

    def parent(k):
        """全文テキストの文書の id → 写本の木の文書（XI-2a → XI-2）"""
        if k in tract_keys:
            return k
        base = k.rstrip("abcdefghijklmnopqrstuvwxyz")
        return base if base in tract_keys else None

    for _, _, keys in WORKS:
        for k in keys:
            if k not in tract_keys:
                raise SystemExit("build_graphs.py: WORKS の %s が CODICES にありません" % k)

    # 並行箇所（data/parallels.xml）
    relations = []
    par = ET.parse(os.path.join(ROOT, "data", "parallels.xml")).getroot()
    for g in par.iter(T + "linkGrp"):
        if g.get("type") != "parallel":
            continue
        ends = [x.split("#doc-", 1)[-1] for x in (g.get("corresp") or "").split()]
        if len(ends) != 2:
            continue
        a, b = tree_key(ends[0]), tree_key(ends[1])
        links = g.findall(T + "link")
        cert = collections.Counter(l.get("cert") or "" for l in links)
        if a not in tract_keys or b not in tract_keys:
            raise SystemExit("build_graphs.py: parallels.xml の %s の文書が CODICES にありません" % g.get(XID))
        relations.append({"type": "parallel", "a": a, "b": b, "subtype": g.get("subtype") or "", "links": len(links),
                          "cert": {k: cert[k] for k in ("high", "medium", "low") if cert[k]},
                          "source": "data/parallels.xml#" + (g.get(XID) or "")})
    # 研究で論じられた関連（data/catalog.xml の <relatedItem type="corpus">）
    by_id = {d["id"]: d for d in cat}
    for src, dst in STUDY:
        d = by_id.get(src)
        r = next((x for x in (d or {}).get("related", []) if x["target"] == dst), None)
        if not r:
            raise SystemExit("build_graphs.py: カタログに doc-%s → doc-%s の <relatedItem type=\"corpus\"> がありません" % (src, dst))
        relations.append({"type": "study", "a": tree_key(src), "b": tree_key(dst), "note": r["note"],
                          "source": "data/catalog.xml#doc-" + src})

    # 人名・地名など（辞書の NPROP × 係り受け解析のレンマ）
    lex = lexicon_names()
    count = collections.defaultdict(collections.Counter)
    for key, sents in parsed:
        tk = parent(key)
        if not tk:
            continue
        for _, _, toks in sents:
            for t in toks:
                if t[2] in lex:
                    count[t[2]][tk] += 1
    names = []
    for lemma in sorted(count, key=lambda x: (-sum(count[x].values()), x)):
        c = count[lemma]
        order = [k for k in (r["key"] for cx in codex_rows for r in cx["tractates"]) if c[k]]
        names.append({"lemma": lemma, "lex": lex[lemma]["id"], "label": lex[lemma]["label"],
                      "total": sum(c.values()), "docs": {k: c[k] for k in order}})

    # 係り受けの木で選べる文書（カタログの順）
    sent_count = {k: (len(s), sum(len(x[2]) for x in s)) for k, s in parsed}
    docs = []
    for d in full:
        k = d["id"]
        if k not in sent_count:
            continue
        docs.append({"key": k, "siglum": d["siglum"], "title": d["title"], "conllu": conllu_path(d["xml"]),
                     "reader": d["reader"], "sentences": sent_count[k][0], "tokens": sent_count[k][1], "tree": parent(k) or ""})

    comment = ("自動生成ファイル: scripts/build_graphs.py が出力します（scripts/build_site.py から。直接編集しない）。"
               "graph.html の〈写本の木〉〈知識グラフ〉〈係り受けの木〉が読む。codices は build_site.py の CODICES（HOME の文書一覧）と "
               "data/fulltext_stats.json の語数（tokens=<w>）・セグメント数・方言、works は build_graphs.py の WORKS（同じ作品の別の写し）、"
               "relations は data/parallels.xml の並行箇所（links=<link> の数）と data/catalog.xml の研究で論じられた関連、"
               "names は data/lexicon.xml で NPROP の項目のうち全文テキストの係り受け解析（CoNLL-U）のレンマに現れるもの（docs=文書ごとの数。"
               "自動解析によるもので、人の目で確かめていない）、docs は係り受けの木で選べる文書（data/catalog.xml の順）。")
    row = lambda r: json.dumps(r, ensure_ascii=False)
    return ('{\n  "_comment": ' + json.dumps(comment, ensure_ascii=False) +
            ',\n  "codices": [\n    ' + ",\n    ".join(row(c) for c in codex_rows) +
            '\n  ],\n  "works": [\n    ' + ",\n    ".join(row({"id": i, "title": t, "members": m}) for i, t, m in WORKS) +
            '\n  ],\n  "relations": [\n    ' + ",\n    ".join(row(r) for r in relations) +
            '\n  ],\n  "names": [\n    ' + ",\n    ".join(row(n) for n in names) +
            '\n  ],\n  "docs": [\n    ' + ",\n    ".join(row(d) for d in docs) + '\n  ]\n}\n')


def conllu_path(xml):
    return CONLLU_DIR + "/" + os.path.splitext(os.path.basename(xml))[0] + ".conllu"


_PARSED = {}


def parse_corpus(cat=None):
    """全文テキストの CoNLL-U を、カタログの順に読む: [(文書の id, 文の列)]（CoNLL-U の無い文書は飛ばす）"""
    cat = cat if cat is not None else catalog()
    out = []
    for d in cat:
        if d["subtype"] not in ("draft", "unannotated") or not d["xml"]:
            continue
        path = os.path.join(ROOT, conllu_path(d["xml"]))
        if not os.path.exists(path):
            continue
        if path not in _PARSED:
            _PARSED[path] = read_conllu(path)
        out.append((d["id"], _PARSED[path]))
    return out


# ---------------------------------------------------------------- data/lemma_graph.json

def build_lemma_graph(cat=None, parsed=None):
    parsed = parsed if parsed is not None else parse_corpus(cat)
    rel_index = {r: i for i, r in enumerate(RELS)}
    freq = collections.Counter()
    lemma_docs = collections.defaultdict(set)
    lemma_pos = collections.defaultdict(collections.Counter)
    edges = collections.Counter()
    edge_docs = collections.defaultdict(set)
    first = collections.defaultdict(list)     # 例: 文書ごとに最初の位置（別の文書から EXAMPLES 個まで）
    extra = collections.defaultdict(list)     # 例が足りないときに使う、同じ文書の 2 つ目以降の位置
    doc_keys = [k for k, _ in parsed]
    for di, (key, sents) in enumerate(parsed):
        for sno, _, toks in sents:
            by_id = {t[0]: t for t in toks}
            case_of = collections.defaultdict(list)
            for t in toks:
                if t[5] == "case" and t[4]:
                    case_of[t[4]].append(t)
            for t in toks:
                p = site_pos(t[3])
                if p in CONTENT and t[2] not in ("", "_"):
                    freq[t[2]] += 1
                    lemma_docs[t[2]].add(di)
                    lemma_pos[t[2]][p] += 1
            for t in toks:
                h = by_id.get(t[4])
                if h is None or t[5] not in rel_index or t[2] in ("", "_") or h[2] in ("", "_"):
                    continue
                if site_pos(t[3]) not in CONTENT or site_pos(h[3]) not in CONTENT:
                    continue
                prep = " ".join(c[2] for c in case_of.get(t[0], [])) if t[5] in WITH_PREP else ""
                k = (h[2], t[5], prep, t[2])
                edges[k] += 1
                edge_docs[k].add(di)
                pos = [di, sno, h[0], t[0]]
                if all(e[0] != di for e in first[k]):
                    if len(first[k]) < EXAMPLES:
                        first[k].append(pos)
                elif len(extra[k]) < EXAMPLES:
                    extra[k].append(pos)
    kept = [k for k, n in edges.items() if n >= MIN_EDGE]
    examples = {k: (first[k] + extra[k])[:EXAMPLES] for k in kept}
    lemmas = sorted({k[0] for k in kept} | {k[3] for k in kept}, key=lambda x: (-freq[x], x))
    lemma_index = {l: i for i, l in enumerate(lemmas)}
    preps = sorted({k[2] for k in kept}, key=lambda p: (p != "", p))
    prep_index = {p: i for i, p in enumerate(preps)}
    kept.sort(key=lambda k: (-edges[k], lemma_index[k[0]], rel_index[k[1]], prep_index[k[2]], lemma_index[k[3]]))
    lemma_rows = [[l, lemma_pos[l].most_common(1)[0][0], freq[l], len(lemma_docs[l])] for l in lemmas]
    edge_rows = [[lemma_index[k[0]], lemma_index[k[3]], rel_index[k[1]], prep_index[k[2]], edges[k], len(edge_docs[k]),
                  sorted(examples[k], key=lambda e: (e[0], e[1], e[2], e[3]))] for k in kept]
    comment = ("自動生成ファイル: scripts/build_graphs.py が出力します（scripts/build_site.py から。直接編集しない）。graph.html の〈レンマのつながり〉が読む。"
               "全文テキストの係り受け解析（source/nhc_fulltext_split/conllu/、Coptic SCRIPTORIUM の NLP による自動解析で、人の目で確かめていない）から、"
               "内容語（品詞 " + "・".join(sorted(CONTENT)) + "）のレンマどうしの係り受けを数えたもの。"
               "lemmas=[レンマ, いちばん多い品詞, 内容語として現れた数, 文書の数]、edges=[係り元のレンマ, 係り先のレンマ, 関係, 前置詞, 数, 文書の数, 例]。"
               "レンマ・関係・前置詞・文書は、それぞれ lemmas・rels・preps・docs の何番目か（0 から）。前置詞は関係が obl・nmod のときの、係り先に case で係る語のレンマ。"
               "例は [文書, 文の番号（CoNLL-U の sent_id の末尾）, 係り元の語の番号, 係り先の語の番号] を 3 つまで。"
               "%d 回以上現れた組だけを書く（%d 組のうち %d 組）。" % (MIN_EDGE, len(edges), len(kept)))
    row = lambda r: json.dumps(r, ensure_ascii=False, separators=(",", ":"))
    return ('{\n  "_comment": ' + json.dumps(comment, ensure_ascii=False) +
            ',\n  "docs": ' + json.dumps(doc_keys, ensure_ascii=False) +
            ',\n  "rels": ' + json.dumps(RELS, ensure_ascii=False) +
            ',\n  "preps": ' + json.dumps(preps, ensure_ascii=False) +
            ',\n  "lemmas": [\n' + ",\n".join(row(r) for r in lemma_rows) +
            '\n  ],\n  "edges": [\n' + ",\n".join(row(r) for r in edge_rows) + '\n  ]\n}\n')


def build(codices, href_for, uncounted, stats_text):
    """build_site.py から: {出力先: 中身}"""
    cat = catalog()
    parsed = parse_corpus(cat)
    return {OUT_GRAPH: build_graph(codices, href_for, uncounted, json.loads(stats_text), cat, parsed),
            OUT_LEMMA: build_lemma_graph(cat, parsed)}


if __name__ == "__main__":
    # 写本と文書の一覧（CODICES）は build_site.py にあるので、build_site.py をそのまま実行する
    sys.exit(subprocess.call([sys.executable, os.path.join(ROOT, "scripts", "build_site.py")] + sys.argv[1:]))
