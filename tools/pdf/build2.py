import re, subprocess, pathlib, html
R = pathlib.Path('/home/claude/worksphere'); W = pathlib.Path('/home/claude/pdfbuild')
INK='#0f172a'; ACC='#4f46e5'; ACC2='#0ea5e9'
CSS = f"""
@page {{ size:A4; }}
*{{box-sizing:border-box}}
body{{font-family:'Inter','Segoe UI',Helvetica,Arial,sans-serif;font-size:10pt;line-height:1.55;color:{INK};margin:0}}
h1{{font-size:21pt;font-weight:800;letter-spacing:-.02em;margin:0 0 14px;padding:0 0 10px 14px;border-left:6px solid {ACC};border-bottom:1px solid #e2e8f0;page-break-before:always}}
h1.first{{page-break-before:avoid}}
h2{{font-size:13.5pt;font-weight:700;color:{ACC};margin:22px 0 6px;page-break-after:avoid}}
h3{{font-size:11pt;font-weight:700;margin:16px 0 4px;page-break-after:avoid}}
p{{margin:6px 0}} li{{margin:2px 0}}
a{{color:{ACC};text-decoration:none}}
table{{border-collapse:separate;border-spacing:0;width:100%;margin:10px 0;font-size:9pt;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;page-break-inside:auto}}
th{{background:{INK};color:#fff;text-align:left;font-weight:600;padding:7px 9px}}
td{{padding:6px 9px;border-top:1px solid #e2e8f0;vertical-align:top}}
tr:nth-child(even) td{{background:#f8fafc}} tr{{page-break-inside:avoid}}
code{{font-family:'DejaVu Sans Mono',monospace;font-size:8.3pt;background:#eef2ff;color:#3730a3;padding:1px 4px;border-radius:4px}}
pre{{background:{INK};color:#e2e8f0;padding:11px 13px;border-radius:8px;font-size:8.2pt;line-height:1.45;white-space:pre-wrap;page-break-inside:avoid}}
pre code{{background:none;color:inherit;padding:0}}
blockquote{{margin:10px 0;padding:8px 14px;background:#f1f5f9;border-left:4px solid {ACC2};border-radius:0 8px 8px 0;color:#334155}}
img{{max-width:100%}} p>img{{display:block;margin:10px auto;border:1px solid #e2e8f0;border-radius:8px;page-break-inside:avoid}}
.badge{{display:inline-block;padding:1px 8px;border-radius:99px;font-size:7.8pt;font-weight:700;margin-right:5px}}
.ok{{background:#dcfce7;color:#166534}} .warn{{background:#fef3c7;color:#92400e}} .info{{background:#e0e7ff;color:#3730a3}}
.cards{{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0}}
.card{{border:1px solid #e2e8f0;border-radius:10px;padding:12px 10px;text-align:center;background:linear-gradient(180deg,#fff,#f8fafc)}}
.card b{{display:block;font-size:20pt;color:{ACC};letter-spacing:-.02em}} .card span{{font-size:8pt;color:#64748b}}
.shots{{display:grid;grid-template-columns:1fr 1fr;gap:12px}}
.shot{{border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;page-break-inside:avoid;background:#fff}}
.shot .bar{{background:#f1f5f9;padding:5px 9px;font-size:7.5pt;color:#64748b;border-bottom:1px solid #e2e8f0}}
.shot .bar i{{display:inline-block;width:7px;height:7px;border-radius:50%;background:#cbd5e1;margin-right:3px}}
.shot img{{width:100%;display:block}} .shot figcaption{{padding:6px 9px;font-size:8.5pt;font-weight:600}}
.toc ol{{list-style:none;padding:0;counter-reset:t}} .toc li{{counter-increment:t;padding:9px 0;border-bottom:1px dashed #cbd5e1;font-size:11.5pt}}
.toc li:before{{content:counter(t,decimal-leading-zero);color:{ACC};font-weight:800;margin-right:14px}}
.cover{{height:297mm;width:210mm;padding:26mm 22mm;background:linear-gradient(160deg,#0f172a 0%,#1e1b4b 55%,#4338ca 100%);color:#fff;position:relative;overflow:hidden}}
.cover:after{{content:'';position:absolute;right:-90px;bottom:-90px;width:380px;height:380px;border-radius:50%;background:radial-gradient(circle,#38bdf8 0%,transparent 70%);opacity:.35}}
.cover .tag{{font-size:9pt;letter-spacing:.25em;text-transform:uppercase;color:#a5b4fc;font-weight:700}}
.cover h1{{all:unset;display:block;font-size:42pt;font-weight:800;line-height:1.05;letter-spacing:-.03em;margin:90mm 0 10px}}
.cover .sub{{font-size:14pt;color:#c7d2fe;max-width:130mm}}
.cover .chips{{margin-top:22px}} .cover .chips span{{display:inline-block;border:1px solid rgba(255,255,255,.3);border-radius:99px;padding:3px 11px;margin:3px 4px 0 0;font-size:8.5pt;color:#e0e7ff}}
.cover .foot{{position:absolute;left:22mm;bottom:22mm;font-size:9pt;color:#a5b4fc;line-height:1.6}}
"""
n=[0]
def mermaid(md):
    def sub(m):
        n[0]+=1; f=W/f'm{n[0]}.mmd'; o=W/f'm{n[0]}.png'; f.write_text(m.group(1))
        subprocess.run(['mmdc','-i',str(f),'-o',str(o),'-b','white','-s','2'],check=True,capture_output=True)
        return f'![]({o})'
    return re.sub(r'```mermaid\n(.*?)```',sub,md,flags=re.S)
def badges(h):
    def td(m):
        c=m.group(1); t=re.sub('<[^>]+>','',c)
        if re.search(r'not (built|run|executed)',t,re.I): k,l='warn','Not run here'
        elif t.startswith('Done'): k,l='ok','Done'
        elif t.startswith('Written') or t.startswith('Files written'): k,l='warn','Written'
        else: return m.group(0)
        rest=re.sub(r'^(Done|Written|Files written)[,\s]*','',c)
        rest=re.sub(r'(,\s*)?<strong>not (built|run|executed)[^<]*</strong>','',rest)
        return f'<td><span class="badge {k}">{l}</span>{rest}</td>'
    return re.sub(r'<td>(.*?)</td>',td,h,flags=re.S)
def md2html(md):
    p=W/'t.md'; p.write_text(md)
    return subprocess.run(['pandoc',str(p),'-f','gfm+raw_html','-t','html','--resource-path',f'{R}:{R}/docs:{W}'],capture_output=True,text=True,check=True).stdout
def build(name,title,sub,chips,parts,cards=None,extra_html=''):
    body=''; toc=[]
    for t in parts:
        h=md2html(mermaid(t)) if not t.startswith('RAW:') else t[4:]
        h=badges(h)
        for m in re.findall(r'<h1[^>]*>(.*?)</h1>',h,re.S): toc.append(html.unescape(re.sub('<[^>]+>','',m)))
        body+=h
    body=body.replace('<h1','<h1',1)
    cards_html=''.join(f'<div class="card"><b>{a}</b><span>{b}</span></div>' for a,b in (cards or []))
    cards_html=f'<div class="cards">{cards_html}</div>' if cards else ''
    cover=f'<div class="cover"><div class="tag">Technical Hands-on Assessment · WorkSphere Project-1</div><h1>{title}</h1><div class="sub">{sub}</div><div class="chips">{"".join(f"<span>{c}</span>" for c in chips)}</div><div class="foot">Multi-tenant project-management SaaS<br>December 2026</div></div>'
    tocs='<div class="toc"><h1 class="first">Contents</h1><ol>'+''.join(f'<li>{html.escape(t)}</li>' for t in toc)+'</ol></div>'
    head=f'<html><head><meta charset="utf-8"><style>{CSS}</style></head><body>'
    (W/f'{name}-cover.html').write_text(head+cover+'</body></html>')
    (W/f'{name}-body.html').write_text(head+tocs+cards_html+body+'</body></html>')
def shots():
    items=''.join(f'<figure class="shot" style="margin:0"><div class="bar"><i></i><i></i><i></i> localhost:3000</div><img src="{p}"><figcaption>{p.stem[3:].replace("-"," ").capitalize()}</figcaption></figure>' for p in sorted((R/'docs/demo').glob('*.png')))
    return f'RAW:<h1>Screenshots</h1><p>Captured from the running application (seeded demo data).</p><div class="shots">{items}</div>'
rd=lambda p:(R/p).read_text()
readme=rd('README.md').replace('# WorkSphere\n','# Project overview\n',1)
build('summary','WorkSphere','Multi-tenant project management with RBAC, optimistic locking, background jobs and a governed AI assistant.',
 ['Next.js','Express','PostgreSQL','Redis · BullMQ','FastAPI','Docker','GitHub Actions'],
 [readme,rd('docs/AI.md'),shots()],
 cards=[('108','API tests passing'),('26','Python tests (97% cov.)'),('31 + 4','Web unit + e2e tests'),('91%','API line coverage')])
build('arch','Architecture, Testing & Operations','System design, data flows, test strategy, incident runbooks and deployment guide.',
 ['Diagrams','Test strategy','Runbooks','Deployment'],
 [rd('docs/DIAGRAMS.md'),rd('docs/TEST_STRATEGY.md'),rd('docs/RUNBOOKS.md'),rd('docs/DEPLOYMENT.md')])
