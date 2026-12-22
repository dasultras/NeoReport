<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns="http://www.w3.org/2005/xpath-functions" xmlns:nr="urn:neoreport"
  xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  exclude-result-prefixes="#all">
  <xsl:include href="xrechnung.xsl"/>

  <xsl:template match="/ubl:Invoice">
    <xsl:variable name="buyer" select="cac:AccountingCustomerParty/cac:Party"/>
    <xsl:variable name="address" select="$buyer/cac:PostalAddress"/>
    <xsl:sequence select="nr:check(cbc:InvoiceTypeCode, cbc:DocumentCurrencyCode, (
      cac:AllowanceCharge, cac:InvoiceLine/cac:AllowanceCharge,
      cac:LegalMonetaryTotal/(cbc:PrepaidAmount, cbc:PayableRoundingAmount)[. != 0]))"/>
    <xsl:variable name="invoice">
      <map>
        <map key="kunde">
          <xsl:sequence select="nr:string('name', $buyer/cac:PartyLegalEntity/cbc:RegistrationName)"/>
          <xsl:sequence select="nr:string('strasse', $address/cbc:StreetName)"/>
          <xsl:sequence select="nr:string('plz', $address/cbc:PostalZone)"/>
          <xsl:sequence select="nr:string('ort', $address/cbc:CityName)"/>
          <xsl:sequence select="nr:string('land', $address/cac:Country/cbc:IdentificationCode[. != 'DE'])"/>
          <xsl:sequence select="nr:string('kundennummer', $buyer/cac:PartyIdentification[1]/cbc:ID)"/>
        </map>
        <map key="rechnung">
          <xsl:sequence select="nr:string('nummer', cbc:ID)"/>
          <xsl:sequence select="nr:string('datum', cbc:IssueDate)"/>
          <xsl:sequence select="nr:string('bestellung', cac:OrderReference/cbc:ID)"/>
        </map>
        <array key="positionen">
          <xsl:for-each select="cac:InvoiceLine">
            <map>
              <xsl:sequence select="nr:string('beschreibung', cac:Item/cbc:Name)"/>
              <xsl:sequence select="nr:string('details', cac:Item/cbc:Description[1])"/>
              <xsl:sequence select="nr:number('menge', cbc:InvoicedQuantity)"/>
              <xsl:sequence select="nr:einheit(cbc:InvoicedQuantity/@unitCode)"/>
              <xsl:sequence select="nr:einzelpreis(cac:Price/cbc:PriceAmount, cac:Price/cbc:BaseQuantity)"/>
              <xsl:sequence select="nr:number('ust', cac:Item/cac:ClassifiedTaxCategory/cbc:Percent)"/>
            </map>
          </xsl:for-each>
        </array>
      </map>
    </xsl:variable>
    <xsl:value-of select="xml-to-json($invoice)"/>
  </xsl:template>
</xsl:stylesheet>
