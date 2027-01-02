<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns="http://www.w3.org/2005/xpath-functions" xmlns:nr="urn:neoreport"
  xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"
  xmlns:xs="http://www.w3.org/2001/XMLSchema" exclude-result-prefixes="#all">
  <xsl:include href="xrechnung.xsl"/>

  <!-- Format 102 is YYYYMMDD -->
  <xsl:function name="nr:datum" as="xs:string?">
    <xsl:param name="date" as="element()?"/>
    <xsl:sequence select="$date/udt:DateTimeString ! replace(., '^(\d{4})(\d{2})(\d{2})$', '$1-$2-$3')"/>
  </xsl:function>

  <xsl:template match="/rsm:CrossIndustryInvoice">
    <xsl:variable name="transaction" select="rsm:SupplyChainTradeTransaction"/>
    <xsl:variable name="agreement" select="$transaction/ram:ApplicableHeaderTradeAgreement"/>
    <xsl:variable name="buyer" select="$agreement/ram:BuyerTradeParty"/>
    <xsl:variable name="address" select="$buyer/ram:PostalTradeAddress"/>
    <xsl:variable name="number" select="rsm:ExchangedDocument/ram:ID"/>
    <xsl:variable name="issued" select="nr:datum(rsm:ExchangedDocument/ram:IssueDateTime)"/>
    <xsl:variable name="settlement" select="$transaction/ram:ApplicableHeaderTradeSettlement"/>
    <xsl:variable name="delivered" select="$transaction/ram:ApplicableHeaderTradeDelivery/ram:ActualDeliverySupplyChainEvent"/>
    <xsl:variable name="period" select="$settlement/ram:BillingSpecifiedPeriod"/>
    <xsl:variable name="line" select="$transaction/ram:IncludedSupplyChainTradeLineItem"/>
    <xsl:variable name="terms" select="$settlement/ram:SpecifiedTradePaymentTerms"/>
    <xsl:variable name="due" select="nr:datum($terms/ram:DueDateDateTime)"/>
    <xsl:variable name="means" select="$settlement/ram:SpecifiedTradeSettlementPaymentMeans"/>
    <!-- 30 and 58 are credit transfers, S is the standard VAT category, # starts structured terms like #SKONTO# -->
    <xsl:sequence select="nr:check(rsm:ExchangedDocument/ram:TypeCode, $settlement/ram:InvoiceCurrencyCode, $due,
      $means/ram:PayeePartyCreditorFinancialAccount/(ram:IBANID, ram:ProprietaryID), (
      $transaction//(ram:SpecifiedTradeAllowanceCharge, ram:SpecifiedLogisticsServiceCharge),
      $settlement/*/(ram:TotalPrepaidAmount, ram:RoundingAmount)[. != 0],
      $line/ram:SpecifiedLineTradeSettlement/ram:BillingSpecifiedPeriod,
      $line/ram:SpecifiedLineTradeDelivery/ram:ActualDeliverySupplyChainEvent, $delivered[$period/ram:StartDateTime],
      $period[count((ram:StartDateTime, ram:EndDateTime)) = 1],
      $means/ram:TypeCode[not(. = ('30', '58'))], $settlement/ram:PaymentReference[not(. = ($number, 'Rechnung ' || $number))],
      $terms/(ram:Description[contains(., '#')], * except (ram:Description, ram:DueDateDateTime)),
      $transaction//ram:ApplicableTradeTax[not(ram:CategoryCode = 'S')]))"/>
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
          <xsl:sequence select="nr:string('nummer', $number)"/>
          <xsl:sequence select="nr:string('datum', $issued)"/>
          <xsl:sequence select="nr:string('leistung_von', nr:datum(($period/ram:StartDateTime, $delivered/ram:OccurrenceDateTime)))"/>
          <xsl:sequence select="nr:string('leistung_bis', nr:datum($period/ram:EndDateTime))"/>
          <xsl:sequence select="nr:string('bestellung', $agreement/ram:BuyerOrderReferencedDocument/ram:IssuerAssignedID)"/>
        </map>
        <array key="positionen">
          <xsl:for-each select="$line">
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
        <map key="konditionen">
          <xsl:sequence select="nr:zahlungsziel($issued, $due)"/>
          <xsl:sequence select="nr:bemerkung((rsm:ExchangedDocument/ram:IncludedNote/ram:Content, $terms/ram:Description))"/>
        </map>
      </map>
    </xsl:variable>
    <xsl:sequence select="nr:check-total($invoice/*/*[@key = 'positionen']/*,
      $settlement/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:DuePayableAmount)"/>
    <xsl:value-of select="xml-to-json($invoice)"/>
  </xsl:template>
</xsl:stylesheet>
