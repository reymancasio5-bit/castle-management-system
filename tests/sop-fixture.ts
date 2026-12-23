import { strToU8, zipSync } from "fflate";

// Generate an ordinary single-page Word document with multilingual text.
export function exampleDocx(): Buffer {
  const xml = (body: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
  return Buffer.from(zipSync({
    "[Content_Types].xml": xml(`
      <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      </Types>`),
    "_rels/.rels": xml(`
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
      </Relationships>`),
    "word/document.xml": xml(`
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t>Guest Check-In</w:t></w:r></w:p>
          <w:p><w:r><w:t>Confirm the arrival time and share directions with the guest.</w:t></w:r></w:p>
          <w:p><w:r><w:t>确认客人到达时间。</w:t></w:r></w:p>
          <w:tbl>
            <w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>
            <w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Check-In Step</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Confirm Keys</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
          <w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>
        </w:body>
      </w:document>`),
  }));
}
