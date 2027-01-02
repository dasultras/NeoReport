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
    <xsl:variable name="number" select="cbc:ID"/>
    <!-- 30 and 58 are credit transfers, S is the standard VAT category, # starts structured terms like #SKONTO# -->
    <xsl:sequence select="nr:check(cbc:InvoiceTypeCode, cbc:DocumentCurrencyCode, cbc:DueDate,
      cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID, (
      cac:AllowanceCharge, cac:InvoiceLine/(cac:AllowanceCharge, cac:InvoicePeriod, cac:Delivery), cac:Delivery[cbc:ActualDeliveryDate and ../cac:InvoicePeriod/cbc:StartDate],
      cac:LegalMonetaryTotal/(cbc:PrepaidAmount, cbc:PayableRoundingAmount)[. != 0],
      cac:InvoicePeriod[count((cbc:StartDate, cbc:EndDate)) = 1],
      cac:PaymentMeans/(cbc:PaymentMeansCode[not(. = ('30', '58'))], cbc:PaymentID[not(. = ($number, 'Rechnung ' || $number))]),
      cac:PaymentTerms/(cbc:Note[contains(., '#')], * except cbc:Note),
      (cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory, cac:InvoiceLine/cac:Item/cac:ClassifiedTaxCategory)[not(cbc:ID = 'S')]))"/>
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
          <xsl:sequence select="nr:string('nummer', $number)"/>
          <xsl:sequence select="nr:string('datum', cbc:IssueDate)"/>
          <xsl:sequence select="nr:string('leistung_von', (cac:InvoicePeriod/cbc:StartDate, cac:Delivery/cbc:ActualDeliveryDate))"/>
          <xsl:sequence select="nr:string('leistung_bis', cac:InvoicePeriod/cbc:EndDate)"/>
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
        <map key="konditionen">
          <xsl:sequence select="nr:zahlungsziel(cbc:IssueDate, cbc:DueDate)"/>
          <!-- Notes start with their subject code, for example #ADU# -->
          <xsl:sequence select="nr:bemerkung((cbc:Note ! replace(., '^#[A-Z]{3}#', ''), cac:PaymentTerms/cbc:Note))"/>
        </map>
      </map>
    </xsl:variable>
    <xsl:sequence select="nr:check-total($invoice/*/*[@key = 'positionen']/*, cac:LegalMonetaryTotal/cbc:PayableAmount)"/>
    <xsl:value-of select="xml-to-json($invoice)"/>
  </xsl:template>
</xsl:stylesheet>
