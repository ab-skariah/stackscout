-- StackScout PostgreSQL schema (from Master Technical Specification)

CREATE TABLE product_categories (
    category_id UUID PRIMARY KEY,
    parent_category_id UUID REFERENCES product_categories(category_id),
    slug VARCHAR(100) UNIQUE NOT NULL,
    display_name VARCHAR(100) NOT NULL
);

CREATE TABLE canonical_products (
    product_id UUID PRIMARY KEY,
    upc_gtin VARCHAR(14) UNIQUE,
    mpn VARCHAR(100),
    brand_name VARCHAR(100) NOT NULL,
    title VARCHAR(255) NOT NULL,
    category_id UUID NOT NULL REFERENCES product_categories(category_id),
    attributes JSONB,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE merchants (
    merchant_id UUID PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    domain VARCHAR(100) UNIQUE NOT NULL,
    accepts_apple_pay BOOLEAN DEFAULT FALSE,
    accepts_paypal BOOLEAN DEFAULT FALSE
);

CREATE TABLE merchant_listings (
    listing_id UUID PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES canonical_products(product_id),
    merchant_id UUID NOT NULL REFERENCES merchants(merchant_id),
    merchant_sku VARCHAR(100) NOT NULL,
    product_url TEXT NOT NULL,
    base_price NUMERIC(10, 2) NOT NULL,
    shipping_cost NUMERIC(10, 2) DEFAULT 0.00,
    in_stock BOOLEAN DEFAULT TRUE,
    last_scraped_at TIMESTAMPTZ NOT NULL,
    UNIQUE(merchant_id, merchant_sku)
);

CREATE TABLE shopping_portals (
    portal_id UUID PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    reward_currency VARCHAR(50) NOT NULL,
    default_cpp_valuation NUMERIC(5, 3) DEFAULT 1.000
);

CREATE TABLE portal_merchant_rates (
    rate_id UUID PRIMARY KEY,
    portal_id UUID NOT NULL REFERENCES shopping_portals(portal_id),
    merchant_id UUID NOT NULL REFERENCES merchants(merchant_id),
    headline_rate NUMERIC(5, 2) NOT NULL,
    base_fallback_rate NUMERIC(5, 2) NOT NULL,
    rate_type VARCHAR(20) CHECK (rate_type IN ('PERCENTAGE', 'FLAT_AMOUNT')),
    stacks_with_promo_codes BOOLEAN DEFAULT FALSE,
    raw_terms_text TEXT,
    terms_hash VARCHAR(64),
    effective_from TIMESTAMPTZ DEFAULT NOW(),
    last_verified_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(portal_id, merchant_id)
);

CREATE TABLE portal_exclusion_rules (
    rule_id UUID PRIMARY KEY,
    rate_id UUID NOT NULL REFERENCES portal_merchant_rates(rate_id) ON DELETE CASCADE,
    rule_priority INT NOT NULL,
    target_type VARCHAR(20) CHECK (target_type IN ('BRAND', 'CATEGORY', 'SKU_KEYWORD', 'GIFT_CARD')),
    target_value VARCHAR(150) NOT NULL,
    override_rate NUMERIC(5, 2) NOT NULL,
    new_customer_only BOOLEAN DEFAULT FALSE,
    source_snippet TEXT,
    confidence_score NUMERIC(3, 2) DEFAULT 1.00
);

CREATE TABLE credit_cards (
    card_id UUID PRIMARY KEY,
    issuer VARCHAR(50) NOT NULL,
    card_name VARCHAR(100) NOT NULL,
    reward_currency VARCHAR(50) NOT NULL,
    base_earn_rate NUMERIC(4, 2) NOT NULL,
    has_extended_warranty BOOLEAN DEFAULT FALSE,
    has_purchase_protection BOOLEAN DEFAULT FALSE,
    has_return_protection BOOLEAN DEFAULT FALSE
);

CREATE TABLE card_category_multipliers (
    multiplier_id UUID PRIMARY KEY,
    card_id UUID NOT NULL REFERENCES credit_cards(card_id),
    mcc_code VARCHAR(10),
    merchant_override_id UUID REFERENCES merchants(merchant_id),
    payment_method_req VARCHAR(30),
    earn_rate NUMERIC(4, 2) NOT NULL,
    spend_cap_amount NUMERIC(10, 2),
    valid_start_date DATE,
    valid_end_date DATE
);

CREATE TABLE card_linked_offers (
    clo_id UUID PRIMARY KEY,
    issuer VARCHAR(50) NOT NULL,
    merchant_id UUID NOT NULL REFERENCES merchants(merchant_id),
    offer_type VARCHAR(20) CHECK (offer_type IN ('STATEMENT_CREDIT', 'PERCENT_BACK', 'BONUS_POINTS')),
    min_spend NUMERIC(10, 2) DEFAULT 0.00,
    rebate_value NUMERIC(10, 2) NOT NULL,
    max_rebate_cap NUMERIC(10, 2),
    is_targeted BOOLEAN DEFAULT TRUE,
    expiration_date DATE NOT NULL
);
