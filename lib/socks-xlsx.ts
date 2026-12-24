import { strToU8, zipSync } from "fflate";
import type { SocksAddress } from "./socks-event";

const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
const columns = ["주문번호", "받는분", "휴대폰", "우편번호", "주소", "품목명", "수량"];
const widths = [17, 17, 19, 14, 66, 22, 10];

function xml(value: string) {
  // Excel also interprets _xHHHH_ sequences inside strings.
  return value.replace(/_x[0-9a-f]{4}_/gi, token => "_x005F" + token)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function row(index: number, cells: (string | number)[]) {
  const data = cells.map((cell, j) => {
    const ref = String.fromCharCode(65 + j) + index;
    if (typeof cell === "number") return `<c r="${ref}" t="n"><v>${cell}</v></c>`;
    // Never infer a formula, numeric phone number, date, etc. from recipient input.
    return `<c r="${ref}" s="${index === 1 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
  });
  return `<row r="${index}" ht="${index === 1 ? 26 : 22}" customHeight="1">${data.join("")}</row>`;
}

export function socksWorkbook(records: (SocksAddress & { orderNo: string })[]) {
  const rows = records.map(({ orderNo, name, phone, zip, address, detail }, i) =>
    row(i + 2, [orderNo, name, phone, zip, detail === "없음" ? address : address + " " + detail, "스포츠 양말", 1]));
  const range = "A1:G" + (records.length + 1);
  return zipSync({
    "[Content_Types].xml": strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`),
    "_rels/.rels": strToU8(`<Relationships xmlns="${packageRel}">
      <Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`),
    "xl/workbook.xml": strToU8(`<workbook xmlns="${main}" xmlns:r="${rel}">
      <sheets><sheet name="배송명단" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="${packageRel}">
      <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>
    </Relationships>`),
    "xl/styles.xml": strToU8(`<styleSheet xmlns="${main}">
      <fonts count="2">
        <font><sz val="11"/><name val="맑은 고딕"/></font>
        <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font>
      </fonts>
      <fills count="3">
        <fill><patternFill patternType="none"/></fill>
        <fill><patternFill patternType="gray125"/></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FF16533F"/><bgColor indexed="64"/></patternFill></fill>
      </fills>
      <borders count="1"><border/></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="3">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1">
          <alignment vertical="center" horizontal="center"/>
        </xf>
        <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1">
          <alignment vertical="center" shrinkToFit="1"/>
        </xf>
      </cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet xmlns="${main}">
      <dimension ref="${range}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${widths.map((w,i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")}</cols>
      <sheetData>${row(1, columns)}${rows.join("")}</sheetData>
      <autoFilter ref="${range}"/>
    </worksheet>`),
  });
}
