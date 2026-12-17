const {chromium}=require('playwright');
const hdr=t=>`<div style="font:7.5pt Inter,sans-serif;color:#64748b;width:100%;padding:0 14mm;display:flex;justify-content:space-between"><span><b style="color:#4f46e5">WorkSphere</b></span><span>${t}</span></div>`;
const ftr=`<div style="font:7.5pt Inter,sans-serif;color:#64748b;width:100%;padding:0 14mm;display:flex;justify-content:space-between"><span>Technical Hands-on Assessment</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
(async()=>{const b=await chromium.launch();
for(const [n,t] of [['summary','Project Summary'],['arch','Architecture, Testing & Operations']]){
 const p=await b.newPage();
 await p.goto(`file:///home/claude/pdfbuild/${n}-cover.html`);await p.pdf({path:`/home/claude/pdfbuild/${n}-cover.pdf`,width:'210mm',height:'297mm',printBackground:true,margin:{top:0,bottom:0,left:0,right:0}});
 await p.goto(`file:///home/claude/pdfbuild/${n}-body.html`);await p.pdf({path:`/home/claude/pdfbuild/${n}-body.pdf`,format:'A4',printBackground:true,displayHeaderFooter:true,headerTemplate:hdr(t),footerTemplate:ftr,margin:{top:'20mm',bottom:'18mm',left:'14mm',right:'14mm'}});}
await b.close()})();
