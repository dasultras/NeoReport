<?xml version="1.0" encoding="UTF-8"?>
<!-- Shared by ubl.xsl and cii.xsl: builds the XML form of JSON that xml-to-json() serializes -->
<xsl:stylesheet version="3.0" expand-text="yes" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns="http://www.w3.org/2005/xpath-functions" xmlns:xs="http://www.w3.org/2001/XMLSchema"
  xmlns:nr="urn:neoreport" exclude-result-prefixes="#all">
  <xsl:output method="text" encoding="UTF-8"/>
  <!-- Exchange property of the route -->
  <xsl:param name="iban" as="xs:string" required="yes"/>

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

  <xsl:function name="nr:zahlungsziel" as="element()">
    <xsl:param name="issued" as="xs:string"/>
    <xsl:param name="due" as="xs:string"/>
    <number key="zahlungsziel_tage">{days-from-duration(xs:date($due) - xs:date($issued))}</number>
  </xsl:function>

  <!-- The template renders this field as Markdown, but the invoice holds plain text -->
  <xsl:function name="nr:bemerkung" as="element()?">
    <xsl:param name="texts" as="xs:string*"/>
    <xsl:sequence select="nr:string('bemerkung', string-join(
      $texts ! replace(normalize-space(.), '([\\`*_\[&lt;&gt;#~])', '\\$1'), '&#10;&#10;'))"/>
  </xsl:function>

  <!-- The template always prints its own account and cannot show the rest, so the PDF would silently contradict the invoice -->
  <xsl:function name="nr:check">
    <xsl:param name="type" as="xs:string?"/>
    <xsl:param name="currency" as="xs:string?"/>
    <xsl:param name="due" as="xs:string?"/>
    <xsl:param name="accounts" as="xs:string*"/>
    <xsl:param name="unsupported" as="element()*"/>
    <xsl:variable name="compact" select="function($value) { upper-case(replace($value, '\s', '')) }"/>
    <xsl:variable name="problems" as="xs:string*">
      <xsl:if test="not($type = '380')">invoice type {$type}</xsl:if>
      <xsl:if test="not($currency = 'EUR')">currency {$currency}</xsl:if>
      <xsl:if test="not($due)">no due date</xsl:if>
      <xsl:if test="empty($accounts)">no IBAN</xsl:if>
      <xsl:for-each select="$accounts[$compact(.) != $compact($iban)]">foreign IBAN {.}</xsl:for-each>
      <xsl:for-each select="$unsupported">{local-name()} {normalize-space(string-join(.//text(), ' '))}</xsl:for-each>
    </xsl:variable>
    <xsl:if test="exists($problems)">
      <xsl:sequence select="error(xs:QName('nr:unsupported'),
        'The invoice template cannot show this invoice correctly: ' || string-join(distinct-values($problems), ', '))"/>
    </xsl:if>
  </xsl:function>

  <!-- Same arithmetic as the invoice template, which prints its own total and not the one of the invoice -->
  <xsl:function name="nr:check-total">
    <xsl:param name="items" as="element()*"/>
    <xsl:param name="payable" as="xs:decimal?"/>
    <xsl:variable name="total" select="sum(
      for $rate in distinct-values($items/*[@key = 'ust']/xs:decimal(.)) return
      let $net := sum($items[*[@key = 'ust'] = $rate]
        /round(xs:decimal(*[@key = 'menge']) * xs:decimal(*[@key = 'einzelpreis']), 2))
      return $net + round($net * $rate div 100, 2))"/>
    <xsl:if test="not($total = $payable)">
      <xsl:sequence select="error(xs:QName('nr:unsupported'),
        'The invoice template cannot show this invoice correctly: total ' || $total || ' instead of ' || $payable)"/>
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
