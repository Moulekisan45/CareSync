// ASCII-only synthetic PDF with a conventional cross-reference table.
module.exports=function pdf(){
 const stream='BT /F1 12 Tf 20 150 Td (Synthetic demonstration only) Tj ET';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'
 ];
 let s='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
 objects.forEach((o,i)=>{xref+=String(s.length).padStart(10,'0')+' 00000 n \n';s+=(i+1)+' 0 obj\n'+o+'\nendobj\n'});
 s+=xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+s.length+'\n%%EOF\n';
 return {name:'synthetic.pdf',type:'application/pdf',data:Buffer.from(s).toString('base64')};
};
