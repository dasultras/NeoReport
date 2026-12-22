<?xml version="1.0" encoding="UTF-8"?>
<!-- Shared by ubl.xsl and cii.xsl: builds the XML form of JSON that xml-to-json() serializes -->
<xsl:stylesheet version="3.0" expand-text="yes" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns="http://www.w3.org/2005/xpath-functions" xmlns:xs="http://www.w3.org/2001/XMLSchema"
  xmlns:nr="urn:neoreport" exclude-result-prefixes="#all">
  <xsl:output method="text" encoding="UTF-8"/>

  <!-- A missing or empty value leaves the key out, so NeoReport names the missing required field -->
  <xsl:function name="nr:string" as="element()?">
    <xsl:param name="key" as="xs:string"/>
    <xsl:param name="value" as="xs:string?"/>
    <xsl:if test="$value">
      <string key="{$key}">{$value}</string>
    </xsl:if>
  </xsl:function>

  <xsl:function name="nr:number" as="element()?">
    <xsl:param name="key" as="xs:string"/>
    <xsl:param name="value" as="xs:string?"/>
    <xsl:if test="$value">
      <number key="{$key}">{$value}</number>
    </xsl:if>
  </xsl:function>

  <!-- The net price applies to the base quantity, which defaults to 1 -->
  <xsl:function name="nr:einzelpreis" as="element()?">
    <xsl:param name="amount" as="xs:decimal?"/>
    <xsl:param name="base" as="xs:decimal?"/>
    <xsl:sequence select="nr:number('einzelpreis', string($amount div ($base, 1)[1]))"/>
  </xsl:function>

  <!-- The invoice template has no fields for these, so the PDF would silently show wrong amounts -->
  <xsl:function name="nr:check">
    <xsl:param name="type" as="xs:string?"/>
    <xsl:param name="currency" as="xs:string?"/>
    <xsl:param name="adjustments" as="element()*"/>
    <xsl:if test="not($type = '380' and $currency = 'EUR' and empty($adjustments))">
      <xsl:sequence select="error(xs:QName('nr:unsupported'),
        'Only EUR invoices of type 380 without allowances, charges, prepayments or rounding can be imported. Found: '
        || string-join(('type ' || $type, 'currency ' || $currency, distinct-values($adjustments/local-name())), ', '))"/>
    </xsl:if>
  </xsl:function>

  <!-- UN/ECE Rec 20/21 unit codes to the units of the invoice template; unknown codes fail its schema -->
  <xsl:function name="nr:einheit" as="element()?">
    <xsl:param name="code" as="xs:string?"/>
    <xsl:variable name="units" select="map {
      'C62': 'Stk.', 'H87': 'Stk.', 'XPP': 'Stk.', 'EA': 'Stk.',
      'HUR': 'Std.', 'LS': 'Pauschal', 'MON': 'Monat', 'KMT': 'km', 'MTK': 'm²'
    }"/>
    <xsl:sequence select="nr:string('einheit', ($units($code), $code)[1])"/>
  </xsl:function>
</xsl:stylesheet>
