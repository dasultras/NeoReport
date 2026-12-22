<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns="http://www.w3.org/2005/xpath-functions" xmlns:nr="urn:neoreport"
  xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"
  exclude-result-prefixes="#all">
  <xsl:include href="xrechnung.xsl"/>

  <xsl:template match="/rsm:CrossIndustryInvoice">
    <xsl:variable name="transaction" select="rsm:SupplyChainTradeTransaction"/>
    <xsl:variable name="agreement" select="$transaction/ram:ApplicableHeaderTradeAgreement"/>
    <xsl:variable name="buyer" select="$agreement/ram:BuyerTradeParty"/>
    <xsl:variable name="address" select="$buyer/ram:PostalTradeAddress"/>
    <xsl:variable name="issued" select="rsm:ExchangedDocument/ram:IssueDateTime/udt:DateTimeString"/>
    <xsl:variable name="settlement" select="$transaction/ram:ApplicableHeaderTradeSettlement"/>
    <xsl:sequence select="nr:check(rsm:ExchangedDocument/ram:TypeCode, $settlement/ram:InvoiceCurrencyCode, (
      $transaction//(ram:SpecifiedTradeAllowanceCharge, ram:SpecifiedLogisticsServiceCharge),
      $settlement/*/(ram:TotalPrepaidAmount, ram:RoundingAmount)[. != 0]))"/>
    <xsl:variable name="invoice">
      <map>
        <map key="kunde">
          <xsl:sequence select="nr:string('name', $buyer/ram:Name)"/>
          <xsl:sequence select="nr:string('strasse', $address/ram:LineOne)"/>
          <xsl:sequence select="nr:string('plz', $address/ram:PostcodeCode)"/>
          <xsl:sequence select="nr:string('ort', $address/ram:CityName)"/>
          <xsl:sequence select="nr:string('land', $address/ram:CountryID[. != 'DE'])"/>
          <xsl:sequence select="nr:string('kundennummer', $buyer/ram:ID[1])"/>
        </map>
        <map key="rechnung">
          <xsl:sequence select="nr:string('nummer', rsm:ExchangedDocument/ram:ID)"/>
          <!-- Format 102 is YYYYMMDD -->
          <xsl:sequence select="nr:string('datum', replace($issued, '^(\d{4})(\d{2})(\d{2})$', '$1-$2-$3'))"/>
          <xsl:sequence select="nr:string('bestellung', $agreement/ram:BuyerOrderReferencedDocument/ram:IssuerAssignedID)"/>
        </map>
        <array key="positionen">
          <xsl:for-each select="$transaction/ram:IncludedSupplyChainTradeLineItem">
            <xsl:variable name="quantity" select="ram:SpecifiedLineTradeDelivery/ram:BilledQuantity"/>
            <xsl:variable name="price" select="ram:SpecifiedLineTradeAgreement/ram:NetPriceProductTradePrice"/>
            <map>
              <xsl:sequence select="nr:string('beschreibung', ram:SpecifiedTradeProduct/ram:Name)"/>
              <xsl:sequence select="nr:string('details', ram:SpecifiedTradeProduct/ram:Description)"/>
              <xsl:sequence select="nr:number('menge', $quantity)"/>
              <xsl:sequence select="nr:einheit($quantity/@unitCode)"/>
              <xsl:sequence select="nr:einzelpreis($price/ram:ChargeAmount, $price/ram:BasisQuantity)"/>
              <xsl:sequence select="nr:number('ust', ram:SpecifiedLineTradeSettlement/ram:ApplicableTradeTax/ram:RateApplicablePercent)"/>
            </map>
          </xsl:for-each>
        </array>
      </map>
    </xsl:variable>
    <xsl:value-of select="xml-to-json($invoice)"/>
  </xsl:template>
</xsl:stylesheet>
