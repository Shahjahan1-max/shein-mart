import {
createContext,
useContext,
useEffect,
useMemo,
useRef,
useState,
type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_URL, getSessionToken, setSessionToken, clearSessionToken, type ApiResponse } from "./api";
import { PdfViewer, fileToBase64 } from "./compat";
import { QRCodeSVG } from "qrcode.react";
import {
formatMoney,
  formatMoneyExact,
toInr,
USD_RATE,
tr,
trCategory,
trStatus,
type Currency,
type Lang,
type StrKey,
} from "./i18n";

// Product photos resolve from ./assets at build time. Vite's glob picks up
// whatever files exist: with no photos on disk the map is empty and cards
// render the honest initial-letter tile; when the real photos land in
// src/assets, the same code serves them with no further change.
const _assetModules = import.meta.glob<string>("./assets/*", {
  eager: true,
  query: "?url",
  import: "default",
});
const IMAGE_MAP: Record<string, string> = {};
for (const [path, url] of Object.entries(_assetModules)) {
  IMAGE_MAP[path.split("/").pop() as string] = url;
}

// Speed fix 2026-10-29: product photos are shipped as WebP (same stems,
// .webp extension) while the DB still stores the original .jpg/.png
// imageAsset values. Prefer the WebP file, fall back to the exact stored
// name (covers already-.webp values and any photo without a WebP copy),
// and return undefined for unknown names so callers keep their existing
// fallback behaviour (category photo, then initial-letter tile).
function resolveProductImage(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  if (name.startsWith("http://") || name.startsWith("https://")) return name;
  const webp = name.replace(/\.[^.]+$/, ".webp");
  return IMAGE_MAP[webp] ?? IMAGE_MAP[name];
}

const CATEGORIES = [
  "All",
  "Electronics",
  "Mobiles",
  "Fashion",
  "Shoes",
  "Watches",
  "Home & Kitchen",
  "Beauty",
  "Cosmetics",
  "Bags",
  "Sports",
];

const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh",
  "Uttarakhand", "West Bengal", "Jammu & Kashmir", "Ladakh", "Puducherry",
  "Chandigarh", "Andaman & Nicobar Islands", "Dadra & Nagar Haveli and Daman & Diu",
  "Lakshadweep",
];

// Country list for account creation (buyer register + seller application
// step 1). The store welcomes sellers and buyers from many countries —
// the Gulf countries, Türkiye, Iran and South Asia are listed first
// (the regions the owner named), then the rest of the world A–Z. The
// choice is stored on the account as profile information only; it never
// changes currency, language or pricing.
const COUNTRIES = [
  "Pakistan", "India", "Bangladesh", "Saudi Arabia", "Iran", "Türkiye",
  "United Arab Emirates", "Qatar", "Kuwait", "Bahrain", "Oman",
  "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Argentina",
  "Armenia", "Australia", "Austria", "Azerbaijan", "Belarus", "Belgium",
  "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Brazil", "Bulgaria",
  "Cambodia", "Canada", "Chile", "China", "Colombia", "Costa Rica",
  "Croatia", "Cyprus", "Czechia", "Denmark", "Dominican Republic",
  "Ecuador", "Egypt", "Estonia", "Ethiopia", "Finland", "France",
  "Georgia", "Germany", "Ghana", "Greece", "Guatemala", "Honduras",
  "Hungary", "Iceland", "Indonesia", "Iraq", "Ireland", "Italy",
  "Jamaica", "Japan", "Jordan", "Kazakhstan", "Kenya", "Kyrgyzstan",
  "Laos", "Latvia", "Lebanon", "Libya", "Lithuania", "Luxembourg",
  "Malaysia", "Maldives", "Malta", "Mauritius", "Mexico", "Moldova",
  "Monaco", "Mongolia", "Montenegro", "Morocco", "Mozambique", "Myanmar",
  "Namibia", "Nepal", "Netherlands", "New Zealand", "Nicaragua",
  "Nigeria", "North Korea", "North Macedonia", "Norway", "Palestine",
  "Panama", "Paraguay", "Peru", "Philippines", "Poland", "Portugal",
  "Romania", "Russia", "Rwanda", "Senegal", "Serbia", "Singapore",
  "Slovakia", "Slovenia", "Somalia", "South Africa", "South Korea",
  "Spain", "Sri Lanka", "Sudan", "Sweden", "Switzerland", "Syria",
  "Taiwan", "Tajikistan", "Tanzania", "Thailand", "Trinidad and Tobago",
  "Tunisia", "Turkmenistan", "Uganda", "Ukraine", "United Kingdom",
  "United States", "Uruguay", "Uzbekistan", "Venezuela", "Vietnam",
  "Yemen", "Zambia", "Zimbabwe", "Other",
];

// Country-aware phone / postal / region rules (mirror of the server's
// tables in actions.ts). The country a customer picks at signup drives
// the phone format they are shown and held to — Pakistan: 03XX XXXXXXX
// (+92), India: 98XXX XXXXX (+91), and so on. Before this, every field
// silently assumed India, so a Pakistani buyer saw an Indian number
// example and could never pass checkout (their 5-digit postal code and
// 11-digit mobile were rejected by India-only rules).
type ClientPhoneSpec = { dial: string; national: number; example: string };
const CLIENT_PHONE_SPECS: Record<string, ClientPhoneSpec> = {
  Pakistan: { dial: "92", national: 10, example: "03XX XXXXXXX" },
  India: { dial: "91", national: 10, example: "98XXX XXXXX" },
  Bangladesh: { dial: "880", national: 10, example: "01XXX XXXXXX" },
  "Saudi Arabia": { dial: "966", national: 9, example: "05X XXX XXXX" },
  Iran: { dial: "98", national: 10, example: "09XX XXX XXXX" },
  "Türkiye": { dial: "90", national: 10, example: "05XX XXX XX XX" },
  "United Arab Emirates": { dial: "971", national: 9, example: "05X XXX XXXX" },
  Qatar: { dial: "974", national: 8, example: "XXXX XXXX" },
  Kuwait: { dial: "965", national: 8, example: "XXXX XXXX" },
  Bahrain: { dial: "973", national: 8, example: "XXXX XXXX" },
  Oman: { dial: "968", national: 8, example: "XXXX XXXX" },
  Afghanistan: { dial: "93", national: 9, example: "07X XXX XXXX" },
  Albania: { dial: "355", national: 9, example: "06X XXX XXXX" },
  Algeria: { dial: "213", national: 9, example: "05XX XX XX XX" },
  Andorra: { dial: "376", national: 6, example: "XXX XXX" },
  Angola: { dial: "244", national: 9, example: "9XX XXX XXX" },
  Argentina: { dial: "54", national: 10, example: "9XX XXXX-XXXX" },
  Armenia: { dial: "374", national: 8, example: "XX XXX XXX" },
  Australia: { dial: "61", national: 9, example: "04XX XXX XXX" },
  Austria: { dial: "43", national: 10, example: "06XX XXXXXXX" },
  Azerbaijan: { dial: "994", national: 9, example: "0XX XXX XX XX" },
  Belarus: { dial: "375", national: 9, example: "XX XXX-XX-XX" },
  Belgium: { dial: "32", national: 9, example: "04XX XX XX XX" },
  Bhutan: { dial: "975", national: 8, example: "17XX XXXX" },
  Bolivia: { dial: "591", national: 8, example: "7XXX XXXX" },
  "Bosnia and Herzegovina": { dial: "387", national: 8, example: "06X XXX XXX" },
  Brazil: { dial: "55", national: 11, example: "XX 9XXXX-XXXX" },
  Bulgaria: { dial: "359", national: 9, example: "08X XXX XXXX" },
  Cambodia: { dial: "855", national: 9, example: "0XX XXX XXXX" },
  Canada: { dial: "1", national: 10, example: "XXX-XXX-XXXX" },
  Chile: { dial: "56", national: 9, example: "9 XXXX XXXX" },
  China: { dial: "86", national: 11, example: "1XX XXXX XXXX" },
  Colombia: { dial: "57", national: 10, example: "3XX XXX XXXX" },
  "Costa Rica": { dial: "506", national: 8, example: "XXXX XXXX" },
  Croatia: { dial: "385", national: 9, example: "09X XXX XXXX" },
  Cyprus: { dial: "357", national: 8, example: "9X XXX XXX" },
  Czechia: { dial: "420", national: 9, example: "XXX XXX XXX" },
  Denmark: { dial: "45", national: 8, example: "XX XX XX XX" },
  "Dominican Republic": { dial: "1809", national: 10, example: "XXX-XXX-XXXX" },
  Ecuador: { dial: "593", national: 9, example: "09X XXX XXXX" },
  Egypt: { dial: "20", national: 10, example: "01X XXXX XXXX" },
  Estonia: { dial: "372", national: 8, example: "5XXX XXXX" },
  Ethiopia: { dial: "251", national: 9, example: "09XX XXX XXX" },
  Finland: { dial: "358", national: 9, example: "04X XXX XXXX" },
  France: { dial: "33", national: 9, example: "06 XX XX XX XX" },
  Georgia: { dial: "995", national: 9, example: "5XX XXX XXX" },
  Germany: { dial: "49", national: 11, example: "01XX XXXXXXX" },
  Ghana: { dial: "233", national: 9, example: "02X XXX XXXX" },
  Greece: { dial: "30", national: 10, example: "69X XXX XXXX" },
  Guatemala: { dial: "502", national: 8, example: "XXXX XXXX" },
  Honduras: { dial: "504", national: 8, example: "XXXX-XXXX" },
  Hungary: { dial: "36", national: 9, example: "06 XX XXX XXXX" },
  Iceland: { dial: "354", national: 7, example: "XXX XXXX" },
  Indonesia: { dial: "62", national: 11, example: "08XX-XXXX-XXXX" },
  Iraq: { dial: "964", national: 10, example: "07XX XXX XXXX" },
  Ireland: { dial: "353", national: 9, example: "08X XXX XXXX" },
  Italy: { dial: "39", national: 10, example: "3XX XXX XXXX" },
  Jamaica: { dial: "1876", national: 10, example: "XXX-XXX-XXXX" },
  Japan: { dial: "81", national: 10, example: "090-XXXX-XXXX" },
  Jordan: { dial: "962", national: 9, example: "07X XXXX XXXX" },
  Kazakhstan: { dial: "7", national: 10, example: "7XX XXX XX XX" },
  Kenya: { dial: "254", national: 9, example: "07XX XXX XXX" },
  Kyrgyzstan: { dial: "996", national: 9, example: "0XXX XXX XXX" },
  Laos: { dial: "856", national: 10, example: "020 XX XXX XXX" },
  Latvia: { dial: "371", national: 8, example: "2X XXX XXX" },
  Lebanon: { dial: "961", national: 8, example: "7X XXX XXX" },
  Libya: { dial: "218", national: 9, example: "09X-XXXXXXX" },
  Lithuania: { dial: "370", national: 8, example: "6XX XXXXX" },
  Luxembourg: { dial: "352", national: 9, example: "6XX XXX XXX" },
  Malaysia: { dial: "60", national: 10, example: "01X-XXX XXXX" },
  Maldives: { dial: "960", national: 7, example: "7XX-XXXX" },
  Malta: { dial: "356", national: 8, example: "79XX XXXX" },
  Mauritius: { dial: "230", national: 8, example: "5XXX XXXX" },
  Mexico: { dial: "52", national: 10, example: "XXX XXX XXXX" },
  Moldova: { dial: "373", national: 8, example: "06X XXX XXX" },
  Monaco: { dial: "377", national: 8, example: "6X XX XX XX" },
  Mongolia: { dial: "976", national: 8, example: "9XXX XXXX" },
  Montenegro: { dial: "382", national: 8, example: "06X XXX XXX" },
  Morocco: { dial: "212", national: 9, example: "06XX-XXXXXX" },
  Mozambique: { dial: "258", national: 9, example: "8X XXX XXXX" },
  Myanmar: { dial: "95", national: 10, example: "09 XXXX XXXX" },
  Namibia: { dial: "264", national: 9, example: "08X XXX XXXX" },
  Nepal: { dial: "977", national: 10, example: "98XXXXXXXX" },
  Netherlands: { dial: "31", national: 9, example: "06 XXXX XXXX" },
  "New Zealand": { dial: "64", national: 9, example: "02X XXX XXXX" },
  Nicaragua: { dial: "505", national: 8, example: "XXXX XXXX" },
  Nigeria: { dial: "234", national: 10, example: "080X XXX XXXX" },
  "North Korea": { dial: "850", national: 10, example: "019X XXX XXXX" },
  "North Macedonia": { dial: "389", national: 8, example: "07X XXX XXX" },
  Norway: { dial: "47", national: 8, example: "XXX XX XXX" },
  Palestine: { dial: "970", national: 9, example: "059X XXX XXX" },
  Panama: { dial: "507", national: 8, example: "6XXX-XXXX" },
  Paraguay: { dial: "595", national: 9, example: "09XX XXX XXX" },
  Peru: { dial: "51", national: 9, example: "9XX XXX XXX" },
  Philippines: { dial: "63", national: 10, example: "09XX XXX XXXX" },
  Poland: { dial: "48", national: 9, example: "XXX XXX XXX" },
  Portugal: { dial: "351", national: 9, example: "9XX XXX XXX" },
  Romania: { dial: "40", national: 9, example: "07XX XXX XXX" },
  Russia: { dial: "7", national: 10, example: "9XX XXX-XX-XX" },
  Rwanda: { dial: "250", national: 9, example: "07X XXX XXXX" },
  Senegal: { dial: "221", national: 9, example: "7X XXX XX XX" },
  Serbia: { dial: "381", national: 9, example: "06X XXX XXXX" },
  Singapore: { dial: "65", national: 8, example: "8XXX XXXX" },
  Slovakia: { dial: "421", national: 9, example: "09XX XXX XXX" },
  Slovenia: { dial: "386", national: 8, example: "0XX XXX XXX" },
  Somalia: { dial: "252", national: 9, example: "6X XXX XXXX" },
  "South Africa": { dial: "27", national: 9, example: "0XX XXX XXXX" },
  "South Korea": { dial: "82", national: 10, example: "010-XXXX-XXXX" },
  Spain: { dial: "34", national: 9, example: "6XX XX XX XX" },
  "Sri Lanka": { dial: "94", national: 9, example: "07X XXX XXXX" },
  Sudan: { dial: "249", national: 9, example: "09X XXX XXXX" },
  Sweden: { dial: "46", national: 9, example: "07X-XXX XX XX" },
  Switzerland: { dial: "41", national: 9, example: "07X XXX XX XX" },
  Syria: { dial: "963", national: 9, example: "09XX XXX XXX" },
  Taiwan: { dial: "886", national: 9, example: "09XX XXX XXX" },
  Tajikistan: { dial: "992", national: 9, example: "9XX XXX XXX" },
  Tanzania: { dial: "255", national: 9, example: "06XX XXX XXX" },
  Thailand: { dial: "66", national: 9, example: "08X XXX XXXX" },
  "Trinidad and Tobago": { dial: "1868", national: 10, example: "XXX-XXX-XXXX" },
  Tunisia: { dial: "216", national: 8, example: "XX XXX XXX" },
  Turkmenistan: { dial: "993", national: 8, example: "6X XXX XXX" },
  Uganda: { dial: "256", national: 9, example: "07XX XXX XXX" },
  Ukraine: { dial: "380", national: 9, example: "0XX XXX XX XX" },
  "United Kingdom": { dial: "44", national: 10, example: "07XXX XXXXXX" },
  "United States": { dial: "1", national: 10, example: "XXX-XXX-XXXX" },
  Uruguay: { dial: "598", national: 8, example: "09X XXX XXX" },
  Uzbekistan: { dial: "998", national: 9, example: "9X XXX XX XX" },
  Venezuela: { dial: "58", national: 10, example: "04XX-XXXXXXX" },
  Vietnam: { dial: "84", national: 9, example: "09X XXX XXXX" },
  Yemen: { dial: "967", national: 9, example: "7XX XXX XXX" },
  Zambia: { dial: "260", national: 9, example: "09X XXX XXXX" },
  Zimbabwe: { dial: "263", national: 9, example: "07X XXX XXXX" },
};
function clientPhoneSpec(country: string | null | undefined): ClientPhoneSpec | null {
  if (!country) return null;
  return CLIENT_PHONE_SPECS[country.trim()] ?? null;
}
function phonePlaceholder(country: string | null | undefined): string {
  const spec = clientPhoneSpec(country);
  return spec ? spec.example : "XXXXX XXXXX";
}
// True when `raw` is a plausible number for `country` (accepts the
// local form with trunk 0, the bare national form, or the full
// international form with the country code). Countries without a spec
// accept any 7–15 digit number.
function phoneValidForCountry(raw: string, country: string | null | undefined): boolean {
  const d = raw.replace(/\D/g, "");
  const spec = clientPhoneSpec(country);
  // No country chosen yet (login / forgot identifier): only a plausible
  // length can be checked. With a country, the number MUST fit that
  // country's format — bare national, trunk-0 local, or full country
  // code form. A wrong-format number is rejected, never accepted.
  if (!spec) return d.length >= 7 && d.length <= 15;
  const trunk = spec.example.startsWith("0");
  if (d.length === spec.national + spec.dial.length && d.startsWith(spec.dial))
    return !(trunk && d[spec.dial.length] === "0");
  if (d.length === spec.national + 1 && d.startsWith("0")) return true;
  return d.length === spec.national && !(trunk && d.startsWith("0"));
}// Postal / ZIP length per country (null = no fixed postal system there,
// the field is optional).
const CLIENT_POSTAL_LENGTH: Record<string, number | null> = {
  Pakistan: 5,
  India: 6,
  Bangladesh: 4,
  "Saudi Arabia": 5,
  "United Arab Emirates": null,
  Qatar: null,
  Kuwait: 5,
  Bahrain: null,
  Oman: null,
  "Türkiye": 5,
  Iran: 10,
};
function postalLengthFor(country: string | null | undefined): number | null | undefined {
  if (!country) return undefined;
  const key = country.trim();
  return key in CLIENT_POSTAL_LENGTH ? CLIENT_POSTAL_LENGTH[key] : undefined;
}
function postalValidForCountry(country: string | null | undefined, pin: string): boolean {
  const v = pin.trim();
  const len = postalLengthFor(country);
  if (len === undefined || len === null) return v.length <= 10;
  return /^\d+$/.test(v) && v.length === len;
}
// Region (state / province) lists for the countries whose buyers the
// store serves most; anywhere else the checkout takes a typed region.
const CLIENT_REGIONS: Record<string, string[]> = {
  India: INDIAN_STATES,
  Pakistan: [
    "Punjab", "Sindh", "Khyber Pakhtunkhwa", "Balochistan",
    "Gilgit-Baltistan", "Azad Jammu & Kashmir", "Islamabad Capital Territory",
  ],
  Bangladesh: [
    "Dhaka", "Chattogram", "Khulna", "Rajshahi", "Barishal", "Sylhet",
    "Rangpur", "Mymensingh",
  ],
  "Saudi Arabia": [
    "Riyadh", "Makkah", "Madinah", "Eastern Province", "Asir", "Tabuk",
    "Qassim", "Ha'il", "Northern Borders", "Jazan", "Najran", "Al Bahah",
    "Al Jawf",
  ],
  "United Arab Emirates": [
    "Abu Dhabi", "Dubai", "Sharjah", "Ajman", "Umm Al Quwain",
    "Ras Al Khaimah", "Fujairah",
  ],
  Qatar: [
    "Doha", "Al Rayyan", "Al Wakrah", "Al Khor", "Umm Salal", "Al Daayen",
    "Al Shahaniya", "Al Shamal",
  ],
  Kuwait: [
    "Al Asimah (Kuwait City)", "Hawalli", "Farwaniya", "Ahmadi", "Jahra",
    "Mubarak Al-Kabeer",
  ],
  Bahrain: ["Capital", "Muharraq", "Northern", "Southern"],
  Oman: [
    "Muscat", "Dhofar", "Musandam", "Al Buraimi", "Ad Dakhiliyah",
    "North Al Batinah", "South Al Batinah", "South Ash Sharqiyah",
    "North Ash Sharqiyah", "Ad Dhahirah", "Al Wusta",
  ],
};
function regionsFor(country: string | null | undefined): string[] | null {
  if (!country) return null;
  return CLIENT_REGIONS[country.trim()] ?? null;
}
// Display a stored phone with its OWN country code: canonical numbers
// already carry the dial code; a legacy bare 10-digit number gets its
// account country's code (India when unknown, as it was collected).
function fmtPhone(phone: string | null | undefined, country: string | null | undefined): string {
  if (!phone) return "";
  const d = phone.replace(/\D/g, "");
  const spec = clientPhoneSpec(country) ?? CLIENT_PHONE_SPECS["India"]!;
  if (d.length > spec.national && d.startsWith(spec.dial)) return `+${d}`;
  if (d.length === 10) return `+${spec.dial} ${d}`;
  return `+${d}`;
}
// The editable national part of a stored phone (for prefilling checkout):
// strips the country code / trunk 0 the canonical form carries.
function nationalPhonePart(phone: string | null | undefined, country: string | null | undefined): string {
  if (!phone) return "";
  const d = phone.replace(/\D/g, "");
  const spec = clientPhoneSpec(country);
  if (!spec) return d;
  if (d.length === spec.national + spec.dial.length && d.startsWith(spec.dial)) return d.slice(spec.dial.length);
  if (d.length === spec.national + 1 && d.startsWith("0")) return d.slice(1);
  return d;
}

type Product = ApiResponse<typeof api, "listProducts">["products"][number];
type User = ApiResponse<typeof api, "login">["user"];
type Order = ApiResponse<typeof api, "listBuyerOrders">["orders"][number];
type Ticket = ApiResponse<typeof api, "listMyTickets">["tickets"][number];
type ChatMessage = ApiResponse<typeof api, "listChatMessages">["messages"][number];
type SellerApplication =
  ApiResponse<typeof api, "listSellerApplications">["applications"][number];
type WalletRequest = ApiResponse<typeof api, "adminWalletRequests">["requests"][number];
type ExternalProduct = ApiResponse<typeof api, "listExternalProducts">["products"][number];

type View =
  | "shop"
  | "external"
  | "cart"
  | "checkout"
  | "orders"
  | "account"
  | "seller"
  | "admin"
  | "support"
  | "info";

const SESSION_KEY = "dropship-session-user";
// Browser-saved catalog: last loaded products stay in localStorage so a
// returning visitor sees products instantly while fresh data loads behind.
const PRODUCTS_CACHE_KEY = "sheinmart-products-cache-v1";
function readProductsCache(): { products: Product[] } | undefined {
  try {
    const raw = localStorage.getItem(PRODUCTS_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.products) && parsed.products.length > 0) return parsed;
  } catch { /* ignore */ }
  return undefined;
}
function saveProductsCache(data: { products: Product[] } | undefined) {
  try {
    if (data && data.products.length > 0) {
      // Never persist seller/admin margin fields in the browser cache.
      const safe = { products: data.products.map((p: any) => { const { basePrice, profitPercent, profitAmount, imageSourceUrl, source, ...rest } = p; return rest; }) };
      localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(safe));
    }
  } catch { /* storage full/unavailable */ }
}
const LANG_KEY = "sheinstore-lang";
const CURRENCY_KEY = "sheinstore-currency";
const THEME_KEY = "sheinstore-theme";
// Storefront-theme preview override (Admin → Theme & Design → Preview):
// lives only in this browser's localStorage, so previewing Fresh Market
// never changes the public site. Value "fresh" or absent.
const PREVIEW_KEY = "sheinstore-theme-preview";

type ThemeMode = "light" | "dark";

function loadSession(): User {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

// Refresh keeps the tab: the last footer tab is saved on every switch
// and restored on the next load. A stored tab is only honoured when
// the restored account may actually use it (admin tab for admins,
// seller tab for sellers, cart/orders for buyers), so a signed-out
// visitor never lands on a members-only tab.
const VIEW_KEY = "sheinstore-view";
const RESTORABLE_VIEWS: View[] = ["shop", "cart", "orders", "account", "seller", "support", "admin"];
const SELLER_TABS: SellerTab[] = ["home", "products", "orders", "wallet", "my", "plans"];
function readStoredTab(): { view: View; sellerTab: SellerTab } | null {
  try {
    const raw = localStorage.getItem(VIEW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { view?: unknown; sellerTab?: unknown };
    if (typeof parsed.view !== "string" || !(RESTORABLE_VIEWS as string[]).includes(parsed.view)) return null;
    const view = parsed.view as View;
    const role = loadSession()?.role;
    if (view === "admin" && role !== "admin") return null;
    if (view === "seller" && role !== "seller") return null;
    if ((view === "cart" || view === "orders") && role !== "buyer") return null;
    const sellerTab = typeof parsed.sellerTab === "string" && (SELLER_TABS as string[]).includes(parsed.sellerTab)
      ? (parsed.sellerTab as SellerTab)
      : "home";
    return { view, sellerTab };
  } catch {
    return null;
  }
}

/* ------------------------- UI prefs (lang + currency) ---------------------- */

type Ui = {
  lang: Lang;
  currency: Currency;
  // Languages / currencies the Admin has switched ON in Settings →
  // Language & Prices. Pickers render only these; `lang` / `currency`
  // above are already the EFFECTIVE values (a switched-off selection
  // has fallen back to English / INR-or-first-ON).
  enabledLangs: Lang[];
  enabledCurrencies: Currency[];
  t: (key: StrKey) => string;
  fmt: (inr: number) => string;
  fmtExact: (inr: number) => string;
  // Store layout design chosen by the Admin in settings ("classic" |
  // "menu" | "topsearch" | "minimal" | "wide"); recolours/rearranges
  // chrome for everyone.
  layout: string;
};

const UiContext = createContext<Ui>({
  lang: "en",
  currency: "INR",
  enabledLangs: ["en", "hi", "ar"],
  enabledCurrencies: ["INR", "USD", "USDT"],
  t: (key) => tr("en", key),
  fmt: (n) => formatMoney(n, "INR"),
  fmtExact: (n) => formatMoneyExact(n, "INR"),
  layout: "classic",
});

function useUi(): Ui {
  return useContext(UiContext);
}

/* ------------------------------ Small pieces ------------------------------ */

function ProductImage({
  product,
  className,
  fallbackSrc,
}: {
  product: Product;
  className?: string;
  fallbackSrc?: string;
}) {
  // Photo fallback: a product without its own photo shows a real photo
  // from its own category when the caller supplies one (ShopView does,
  // from the catalog). The initial-letter tile is only the last resort
  // for surfaces without a category photo (cart/order rows).
  const src = resolveProductImage(product.imageAsset);
  const [failed, setFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  // If this product's photo was replaced/renamed, restart with the new src.
  useEffect(() => { setFailed(false); setFallbackFailed(false); }, [src, fallbackSrc]);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={product.name}
        className={className ?? "h-full w-full object-cover"}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  }
  if (fallbackSrc && !fallbackFailed) {
    return (
      <img
        src={fallbackSrc}
        alt={product.name}
        className={className ?? "h-full w-full object-cover"}
        loading="lazy"
        decoding="async"
        onError={() => setFallbackFailed(true)}
      />
    );
  }
  return (
    <div
      aria-hidden
      className="flex h-full w-full items-center justify-center bg-[var(--surface-alt)] font-display text-4xl font-bold text-[var(--accent)]"
    >
      {product.name.charAt(0)}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
  label,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-10 shrink-0 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors ${
        active
          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
          : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
      }`}
    >
      {children}
    </button>
  );
}


function CopyableValue({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id); }, [copied]);
  return (
    <span className="mt-1 flex items-start gap-2">
      <span className="min-w-0 flex-1 break-all font-mono text-[12px] leading-snug text-[var(--text)]">{label ? `${label}: ` : ""}{value}</span>
      <button type="button" aria-label={`Copy ${label ?? "value"}`} onClick={async (e) => { e.stopPropagation(); try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* clipboard unavailable */ } }} className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">{copied ? "✓ Copied" : "Copy"}</button>
    </span>
  );
}
function WalletRefLines({ reference, details }: { reference?: string | null; details?: string | null }) {
  const parts = [reference, details].filter(Boolean) as string[];
  if (!parts.length) return null;
  return (<>{parts.map((p, i) => {
    const m = p.match(/0x[a-fA-F0-9]{20,}/);
    if (m) {
      const rest = p.replace(m[0], "").replace(/^[\s·\-—:]+|[\s·\-—:]+$/g, "");
      return (<span key={i} className="block"><CopyableValue value={m[0]} label="Address" />{rest && <span className="mt-0.5 block text-[12px] text-[var(--dim)]">{rest}</span>}</span>);
    }
    return p.length > 24 ? <CopyableValue key={i} value={p} /> : <span key={i} className="block text-[12px] text-[var(--dim)]">{p}</span>;
  })}</>);
}

function StatusBadge({ status }: { status: string }) {
  const { lang } = useUi();
  const colors: Record<string, string> = {
    Pending: "bg-amber-100 text-amber-900",
    pending: "bg-amber-100 text-amber-900",
    Confirmed: "bg-sky-100 text-sky-900",
    Shipped: "bg-indigo-100 text-indigo-900",
    Delivered: "bg-emerald-100 text-emerald-900",
    Cancelled: "bg-rose-100 text-rose-900",
    Open: "bg-amber-100 text-amber-900",
    Answered: "bg-emerald-100 text-emerald-900",
    Closed: "bg-stone-200 text-stone-800",
    approved: "bg-emerald-100 text-emerald-900",
    completed: "bg-emerald-100 text-emerald-900",
    paid: "bg-emerald-600 text-white",
    rejected: "bg-rose-100 text-rose-900",
    none: "bg-stone-200 text-stone-800",
  };
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${colors[status] ?? "bg-stone-200 text-stone-800"}`}
    >
      {trStatus(lang, status)}
    </span>
  );
}

/* Green "Verified ✓" pill shown wherever a verified seller/store appears. */
function VerifiedBadge({ className }: { className?: string }) {
  const { t } = useUi();
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white ${className ?? ""}`}
    >
      {t("verif.badge")}
    </span>
  );
}

/* Green "Verified ✓" pill shown right next to a VERIFIED seller's name
   (Account menu header + Profile section header) — the exact same pill
   as the seller/merchant header uses. Rendered ONLY when the account is
   a seller whose application is approved — the same verification that
   shows the "Verified seller ✓" banner. Pending/rejected sellers and
   buyers (no verification flow) never get a pill. */
/* Plan label + extra-commission chip shown with the seller wherever the
   plan matters (Admin seller/wallet cards, seller dashboard). Paid plans
   get a gold highlight; Free stays a quiet neutral pill. */
function PlanBadge({ planId, bonusPct }: { planId?: string; bonusPct?: number }) {
  const { t } = useUi();
  const pid = planId === "growth" || planId === "business" ? planId : "free";
  const pct = bonusPct ?? (pid === "growth" ? 5 : pid === "business" ? 10 : 0);
  return (
    <span
      title={pct > 0 ? t("plan.bonus").replace("{pct}", String(pct)) : undefined}
      className={pid === "free"
        ? "inline-flex h-[18px] shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] text-[var(--dim)]"
        : pid === "growth"
          ? "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-emerald-700/25 bg-emerald-600/10 px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] text-emerald-700"
          : "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-amber-700/25 bg-amber-500/10 px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] text-amber-700"}>
      {pid !== "free" && <span className="flex [&>svg]:h-2.5 [&>svg]:w-2.5" aria-hidden>{aCrown}</span>}
      {t(`plan.${pid}`)}
      {pct > 0 && <span className="font-medium normal-case tracking-normal opacity-80">· +{pct}%</span>}
    </span>
  );
}

/* Plan theme (2027-01-01): Growth emerald / Business gold accent used
   across profile header, dashboard sidebar, wallet + plan cards so a
   paid plan is felt everywhere, not only on the plan card. */
function planTheme(planId?: string) {
  if (planId === "growth") return { paid:true, ring:"ring-emerald-400", bar:"bg-emerald-400", active:"bg-gradient-to-r from-emerald-700 to-teal-600 text-white shadow-sm", soft:"bg-gradient-to-br from-emerald-600/15 via-teal-500/10 to-[var(--surface)]", border:"border-emerald-500/60", text:"text-emerald-600", chip:"border border-emerald-700/25 bg-emerald-600/10 text-emerald-700" };
  if (planId === "business") return { paid:true, ring:"ring-amber-400", bar:"bg-amber-400", active:"bg-gradient-to-r from-amber-500 to-yellow-500 text-amber-950 shadow-sm", soft:"bg-gradient-to-br from-amber-500/20 via-yellow-400/10 to-[var(--surface)]", border:"border-amber-400/80", text:"text-amber-600", chip:"border border-amber-700/25 bg-amber-500/10 text-amber-700" };
  return { paid:false, ring:"ring-white", bar:"bg-[var(--gold)]", active:"bg-[var(--accent)] text-[var(--accent-ink)]", soft:"bg-[#E2F1EE]", border:"border-[var(--border)]", text:"text-[var(--accent)]", chip:"bg-[var(--surface-alt)] text-[var(--dim)]" };
}

// Seller account freeze (2026-12-28): professional badge + live countdown.
function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function useNowTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
function FreezeBadge({ frozen, deadlineAt }: { frozen?: boolean; deadlineAt?: string | null }) {
  const { t } = useUi();
  const now = useNowTick(!!deadlineAt && !frozen);
  if (frozen) return <span className="inline-flex shrink-0 items-center rounded-full bg-sky-700 px-2 py-0.5 text-[11px] font-extrabold text-white shadow-sm">{t("freeze.badge")}</span>;
  if (deadlineAt) return <span className="inline-flex shrink-0 items-center rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-extrabold text-white shadow-sm">{t("freeze.timerBadge").replace("{time}", fmtCountdown(new Date(deadlineAt).getTime() - now))}</span>;
  return null;
}
function SellerFreezeBanner({ freeze, onGoOrders, onGoSupport }: { freeze: any; onGoOrders?: () => void; onGoSupport?: () => void }) {
  const { t } = useUi();
  const deadlineAt = freeze?.freezeDeadlineAt ?? null;
  const now = useNowTick(!!deadlineAt && !freeze?.accountFrozen);
  if (!freeze?.accountFrozen && !deadlineAt) return null;
  const frozen = !!freeze.accountFrozen;
  return (
    <div role="alert" className={`overflow-hidden rounded-2xl border-2 shadow-sm ${frozen ? "border-sky-600 bg-sky-50" : "border-rose-500 bg-rose-50"}`}>
      <div className={`flex flex-wrap items-center gap-2 px-4 py-2.5 text-white ${frozen ? "bg-sky-700" : "bg-rose-600"}`}>
        <p className="min-w-0 flex-1 font-display text-sm font-extrabold">{frozen ? t("freeze.sellerTitle") : t("freeze.warnTitle")}</p>
        {!frozen && deadlineAt && <span className="shrink-0 rounded-full bg-white px-2.5 py-1 font-display text-sm font-extrabold tabular-nums text-rose-700">⏳ {t("freeze.timeLeft")}: {fmtCountdown(new Date(deadlineAt).getTime() - now)}</span>}
        {frozen && <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-sky-800">{t("freeze.badge")}</span>}
      </div>
      <div className="px-4 py-3">
        <p className="text-sm leading-relaxed text-[var(--text)]">{frozen ? t("freeze.sellerWhat") : t("freeze.warnWhat")}</p>
        {(frozen ? freeze.freezeReason : freeze.freezeWarningReason) ? <p className="mt-1.5 text-sm text-[var(--text)]"><strong>{t("freeze.reasonLabel")}:</strong> {frozen ? freeze.freezeReason : freeze.freezeWarningReason}</p> : null}
        {!frozen && deadlineAt && <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{new Date(deadlineAt).toLocaleString()}</p>}
        <div className="mt-2.5 flex flex-wrap gap-2">
          {onGoOrders && <button type="button" onClick={onGoOrders} className={primaryBtn + " px-3.5 py-2 text-xs"}>{t("snotice.goWallet")}</button>}
          {onGoSupport && <button type="button" onClick={onGoSupport} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-bold text-[var(--accent)]">{t("verif.contactSupport")}</button>}
        </div>
      </div>
    </div>
  );
}

function VerifiedNamePill({ user }: { user: NonNullable<User> }) {
  if (user.role !== "seller" || user.verificationStatus !== "approved") return null;
  return <VerifiedBadge className="ml-2 align-middle" />;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="block">
      <span className="mb-1 block text-sm font-medium text-[var(--text)]">
        {label}
      </span>
      {children}
    </div>
  );
}

/* Written validation: a specific message under the field (never just a red
   border) plus a summary box naming the section and what is left. */
function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return (
    <span role="alert" className="mt-1 block text-xs font-semibold leading-snug text-rose-600">
      ⚠ {msg}
    </span>
  );
}

function errInputCls(hasError: boolean): string {
  return hasError
    ? inputCls + " border-rose-500 bg-[var(--danger-bg)]"
    : inputCls;
}

function ValidationSummary({
  sectionLabel,
  items,
}: {
  sectionLabel: string;
  items: Array<{ label: string; msg: string }>;
}) {
  const { t } = useUi();
  if (items.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-300 bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
    >
      <p className="font-display font-bold">
        {sectionLabel}: {items.length} {t("val.left")} —{" "}
        {items.map((i) => i.label).join(", ")}
      </p>
      <p className="mt-1 font-semibold">{t("val.summaryTitle")}</p>
      <ul className="mt-1 list-inside list-disc flex flex-col gap-0.5">
        {items.map((i) => (
          <li key={i.label}>
            <strong>{i.label}:</strong> {i.msg}
          </li>
        ))}
      </ul>
    </div>
  );
}

function digitsOf(v: string): string {
  let d = v.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

function isEmailOk(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

// Small "NEW" highlight for features added in the latest update, so the
// owner can spot at a glance what changed. When it carries an `id`,
// tapping it dismisses that highlight for good — the dismissal is saved
// in this browser (localStorage) so the badge stays gone after reloads
// too. Theme colours only, no motion.
// The badge is a <span>, NOT a <button>: it often sits inside a nav or
// drawer row that is itself a <button>, and a button-in-button is invalid
// HTML — the tap then landed on the badge, which swallowed it
// (stopPropagation) so the row never navigated until the badge was tapped
// away first. The tap now both dismisses the badge AND reaches the row,
// so one tap navigates.
const DISMISSED_BADGES_KEY = "sheinstore-dismissed-badges";
const BADGE_DISMISSED_EVENT = "sheinstore:badge-dismissed";
function loadDismissedBadges(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_BADGES_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
// Dismiss a NEW highlight for good. Any badge showing this id hides at
// once, even when the tap lands on the parent row instead of the badge.
function dismissBadge(id: string) {
  const set = loadDismissedBadges();
  set.add(id);
  try {
    localStorage.setItem(DISMISSED_BADGES_KEY, JSON.stringify([...set]));
  } catch { /* storage full/blocked — still hide for this view */ }
  try {
    window.dispatchEvent(new CustomEvent(BADGE_DISMISSED_EVENT, { detail: id }));
  } catch { /* non-DOM environment — ignore */ }
}
function NewBadge({ className, id }: { className?: string; id?: string }) {
  const { t } = useUi();
  const [dismissed, setDismissed] = useState<boolean>(
    () => !!id && loadDismissedBadges().has(id),
  );
  useEffect(() => {
    if (!id) return;
    const onDismiss = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setDismissed(true);
    };
    window.addEventListener(BADGE_DISMISSED_EVENT, onDismiss);
    return () => window.removeEventListener(BADGE_DISMISSED_EVENT, onDismiss);
  }, [id]);
  if (id && dismissed) return null;
  const cls = `inline-flex shrink-0 items-center rounded-full bg-[var(--gold)] px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wider text-[var(--gold-ink)] ${className ?? ""}`;
  if (!id) return <span className={cls}>{t("common.new")}</span>;
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={`${t("common.new")} — ${t("common.dismissNew")}`}
      title={t("common.dismissNew")}
      onClick={() => dismissBadge(id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          dismissBadge(id);
        }
      }}
      className={cls + " cursor-pointer"}
    >
      {t("common.new")} ✕
    </span>
  );
}

function EmptyState({
  title,
  text,
  actionLabel,
  onAction,
}: {
  title: string;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
      <h2 className="font-display text-xl font-bold text-[var(--text)]">{title}</h2>
      <p className="mx-auto mt-2 max-w-sm text-sm text-[var(--dim)]">{text}</p>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className={primaryBtn + " mt-4"}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";

const primaryBtn =
  "rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] shadow-sm disabled:opacity-50";
const goldBtn =
  "rounded-xl bg-[var(--gold)] px-4 py-2.5 text-sm font-bold text-[var(--gold-ink)] shadow-sm disabled:opacity-50";
const ghostBtn =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)] disabled:opacity-50";


// Price-mix order (2026-12-31): bare (high price) aur chhote (low price)
// products upar se hi sath sath show hon - catalog order grouped tha, is
// liye top par ya sirf saste ya sirf mehnge ate thay. Products ko price
// ke 4 bands mein baant kar high, low, mid-high, mid-low round-robin
// interleave karte hain; band ke andar seed-hash order hai taake har
// visit par mix thoda badle lekin browsing ke doran stable rahe, aur
// same category lagatar na aye (home par).
function mixProductsByPrice<T extends { id: number; buyerPrice: number; category: string }>(list: T[], seed: number): T[] {
  if (list.length < 4) return list;
  const hash = (id: number) => {
    let h = (id * 2654435761 + seed * 40503) >>> 0;
    h ^= h >> 13; h = (h * 1274126177) >>> 0; h ^= h >> 16;
    return h;
  };
  const byPrice = [...list].sort((a, b) => a.buyerPrice - b.buyerPrice || a.id - b.id);
  const bands: T[][] = [[], [], [], []];
  byPrice.forEach((item, i) => {
    bands[Math.min(3, Math.floor((i / byPrice.length) * 4))]!.push(item);
  });
  for (const band of bands) band.sort((a, b) => hash(a.id) - hash(b.id));
  const order = [3, 0, 2, 1];
  const out: T[] = [];
  let remaining = list.length;
  while (remaining > 0) {
    for (const b of order) {
      const next = bands[b]!.shift();
      if (next) { out.push(next); remaining -= 1; }
    }
  }
  // Same category lagatar aye to aage wale alag category se swap.
  for (let i = 1; i < out.length; i += 1) {
    if (out[i]!.category === out[i - 1]!.category) {
      const j = out.findIndex((x, k) => k > i && x.category !== out[i - 1]!.category && (k + 1 >= out.length || out[k + 1]!.category !== out[i]!.category));
      if (j > i) { const tmp = out[i]!; out[i] = out[j]!; out[j] = tmp; }
    }
  }
  return out;
}

/* ------------------------------ Product card ------------------------------ */

function ProductCard({
  product,
  user,
  onAddToCart,
  onAddToMyStore,
  inMyStore,
  dense,
  fallbackImage,
  onOpen,
  onBuyNow,
}: {
  product: Product;
  user: User;
  onAddToCart: (p: Product) => void;
  onOpen?: (p: Product) => void;
  onBuyNow?: (p: Product) => void;
  // Shop is where sellers add products to their own store (restored):
  // a seller tapping "Add to My Store" here adds the product directly,
  // and it then shows only in the seller's Products tab. Buyers keep
  // Add to Cart.
  onAddToMyStore?: (p: Product) => void;
  inMyStore?: boolean;
  // Dense = the 3-column phone grid: cards are ~110px wide there, so
  // padding, type and the profit line all step down one size and the
  // button stays fully tappable without any text spilling out.
  dense?: boolean;
  fallbackImage?: string;
}) {
  const { t, fmt, lang } = useUi();
  const discount = product.oldPrice
    ? Math.round((1 - product.buyerPrice / product.oldPrice) * 100)
    : 0;
  return (
    <article className="product-card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm transition-shadow hover:shadow-lg">
      <div
      className={`product-media relative aspect-square overflow-hidden ${onOpen ? "cursor-pointer" : ""}`}
      onClick={onOpen ? () => onOpen(product) : undefined}
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onKeyDown={
        onOpen
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen(product);
              }
            }
          : undefined
      }
    >
        <ProductImage product={product} fallbackSrc={fallbackImage} />
        {discount > 0 && (
          <span className="absolute left-2 top-2 rounded-md bg-[var(--gold)] px-1.5 py-0.5 text-xs font-bold text-[var(--gold-ink)]">
            -{discount}%
          </span>
        )}
        {product.stock <= 0 && (
          <span className="absolute right-2 top-2 rounded-md bg-rose-600 px-1.5 py-0.5 text-xs font-bold text-white">
            {t("shop.outOfStock")}
          </span>
        )}
      </div>
      <div className={`flex flex-1 flex-col gap-1.5 ${dense ? "p-2" : "p-3"}`}>
        <p className={`font-semibold uppercase tracking-wide text-[var(--dim)] ${dense ? "text-[10px]" : "text-xs"}`}>
          {trCategory(lang, product.category)}
        </p>
        <h3 onClick={onOpen ? () => onOpen(product) : undefined} className={`line-clamp-2 font-semibold leading-snug text-[var(--text)] ${dense ? "text-[13px]" : "text-sm"} ${onOpen ? "cursor-pointer" : ""}`}>
          {product.name}
        </h3>
        <div className="mt-auto pt-1">
          <p className={`font-extrabold leading-tight tracking-tight text-[var(--text)] ${dense ? "text-[15px]" : "text-lg"}`}>
            {fmt(product.buyerPrice)}
          </p>
          {product.oldPrice && product.oldPrice > product.buyerPrice && (
            <p className="mt-0.5 text-xs text-[var(--dim)] line-through">
              {fmt(product.oldPrice)}
            </p>
          )}
          {user && user.role !== "buyer" && (
            <p className={`mt-1.5 inline-block rounded-md bg-[var(--surface-alt)] px-1.5 py-0.5 font-semibold text-[var(--accent)] ${dense ? "text-[10px] leading-snug" : "text-xs"}`}>
              {t("shop.sellerProfit")} {fmt(product.profitAmount)} ({product.profitPercent}%)
            </p>
          )}
        </div>
        <div className="mt-2 flex flex-col gap-1.5">
          {(!user || user.role === "buyer") && (
            <>
            <button
              type="button"
              aria-label={`Add ${product.name} to cart`}
              disabled={product.stock <= 0}
              onClick={() => onAddToCart(product)}
              className={goldBtn + (dense ? " w-full px-0.5 py-2 text-xs leading-tight" : " w-full py-2")}
            >
              {t("shop.addToCart")}
            </button>
            {onBuyNow && (
              <button
                type="button"
                aria-label={`Buy ${product.name} now`}
                disabled={product.stock <= 0}
                onClick={() => onBuyNow(product)}
                className={primaryBtn + (dense ? " w-full px-0.5 py-2 text-xs leading-tight" : " w-full py-2")}
              >
                {t("shop.buyNow")}
              </button>
            )}
            </>
          )}
          {user?.role === "seller" &&
            (inMyStore ? (
              <p className="rounded-lg bg-[var(--surface-alt)] px-2 py-2 text-center text-sm font-bold text-[var(--accent)]">
                {t("shop.inStore")}
              </p>
            ) : (
              <button
                type="button"
                aria-label={`Add ${product.name} to my store`}
                disabled={product.stock <= 0}
                onClick={() => onAddToMyStore?.(product)}
                className={primaryBtn + (dense ? " w-full px-0.5 py-2 text-xs leading-tight" : " w-full py-2")}
              >
                {t("shop.addToStore")}
              </button>
            ))}

        </div>
      </div>
    </article>
  );
}

/* --------------------------------- Shop ---------------------------------- */

const AMAZON_INDIA_URL = "https://www.amazon.in";
const SHEIN_INDIA_URL = "https://www.sheinindia.in/";
const ALIBABA_URL = "https://www.alibaba.com";
const ALIEXPRESS_URL = "https://www.aliexpress.com";
const EBAY_URL = "https://www.ebay.com";

const GRID_KEY = "sheinstore-grid-cols";

/* ------------------------------ Product detail ------------------------------
   Opens when a shop product is tapped: the full product page with order
   options (quantity, Add to Cart, Buy Now) plus related products from the
   same category. Rendered from ShopView so it reuses the shop's cart and
   store actions. */
function ProductDetail({
  product,
  user,
  onBack,
  onAddToCartQty,
  onAddToMyStore,
  inMyStore,
  myStoreIds,
  related,
  onOpenProduct,
  onMoreInCategory,
  fallbackImage,
}: {
  product: Product;
  user: User;
  onBack: () => void;
  onAddToCartQty: (p: Product, qty: number, buyNow: boolean) => void;
  onAddToMyStore?: (p: Product) => void;
  inMyStore?: boolean;
  myStoreIds: Set<number>;
  related: Product[];
  onOpenProduct: (p: Product) => void;
  onMoreInCategory: () => void;
}) {
  const { t, fmt, lang } = useUi();
  const [qty, setQty] = useState(1);
  const discount =
    product.oldPrice && product.oldPrice > product.buyerPrice
      ? Math.round((1 - product.buyerPrice / product.oldPrice) * 100)
      : 0;
  const maxQty = Math.max(1, Math.min(product.stock, 99));
  const safeQty = Math.min(qty, maxQty);
  return (
    <div>
      <button type="button" onClick={onBack} className={ghostBtn + " px-3 py-2 text-sm"}>
        &larr; {t("shop.backToShop")}
      </button>
      <article className="mt-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
        <div className="grid gap-0 md:grid-cols-2">
          <div className="relative aspect-square overflow-hidden">
            <ProductImage product={product} fallbackSrc={fallbackImage} />
            {discount > 0 && (
              <span className="absolute left-2 top-2 rounded-md bg-[var(--gold)] px-1.5 py-0.5 font-display text-xs font-bold text-[var(--gold-ink)]">
                -{discount}%
              </span>
            )}
            {product.stock <= 0 && (
              <span className="absolute right-2 top-2 rounded-md bg-rose-600 px-1.5 py-0.5 text-xs font-bold text-white">
                {t("shop.outOfStock")}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-2 p-4 sm:p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
              {trCategory(lang, product.category)}
            </p>
            <h1 className="font-display text-xl font-extrabold leading-tight text-[var(--text)] sm:text-2xl">
              {product.name}
            </h1>
            <p className="font-display text-2xl font-extrabold leading-tight tracking-tight text-[var(--text)]">
              {fmt(product.buyerPrice)}
            </p>
            {product.oldPrice && product.oldPrice > product.buyerPrice && (
              <p className="text-sm text-[var(--dim)] line-through">{fmt(product.oldPrice)}</p>
            )}
            {user && user.role !== "buyer" && (
              <p className="inline-block w-fit rounded-md bg-[var(--surface-alt)] px-1.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
                {t("shop.sellerProfit")} {fmt(product.profitAmount)} ({product.profitPercent}%)
              </p>
            )}
            {product.stock > 0 ? (
              <p className="text-sm font-semibold text-emerald-600">{t("shop.inStock")}</p>
            ) : (
              <p className="text-sm font-semibold text-rose-600">{t("shop.outOfStock")}</p>
            )}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-sm leading-relaxed text-[var(--text)]">
              <p className="font-display font-bold">{t("shop.deliveryTitle")}</p>
              <ul className="mt-1.5 flex flex-col gap-1 text-[13px]">
                <li>&#10003; {t("shop.codLine")}</li>
                <li>&#10003; {t("shop.prepaidLine")}</li>
                <li>&#10003; {t("shop.trackLine")}</li>
                <li>&#10003; {t("shop.returnLine")}</li>
              </ul>
            </div>
            {product.description ? (
              <p className="mt-1 text-sm leading-relaxed text-[var(--text)]">{product.description}</p>
            ) : null}
            <div className="mt-auto pt-3">
              {(!user || user.role === "buyer") && (
                <>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold text-[var(--text)]">{t("shop.quantity")}</span>
                    <div className="flex items-center rounded-lg border border-[var(--border)]">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={safeQty <= 1}
                        onClick={() => setQty((q) => Math.max(1, q - 1))}
                        className="px-3 py-2 font-bold disabled:opacity-40"
                      >
                        &minus;
                      </button>
                      <span className="min-w-10 text-center font-bold">{safeQty}</span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        disabled={safeQty >= maxQty}
                        onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                        className="px-3 py-2 font-bold disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={product.stock <= 0}
                      onClick={() => onAddToCartQty(product, safeQty, false)}
                      className={goldBtn + " flex-1 py-2.5"}
                    >
                      {t("shop.addToCart")}
                    </button>
                    <button
                      type="button"
                      disabled={product.stock <= 0}
                      onClick={() => onAddToCartQty(product, safeQty, true)}
                      className={primaryBtn + " flex-1 py-2.5"}
                    >
                      {t("shop.buyNow")}
                    </button>
                  </div>
                </>
              )}
              {user?.role === "seller" &&
                (inMyStore ? (
                  <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-center font-display text-sm font-bold text-[var(--accent)]">
                    {t("shop.inStore")}
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => onAddToMyStore?.(product)}
                    className={goldBtn + " w-full py-2.5"}
                  >
                    {t("shop.addToStore")}
                  </button>
                ))}
            </div>
          </div>
        </div>
      </article>
      {related.length > 0 && (
        <section className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold text-[var(--text)]">
              {t("shop.relatedProducts")}
            </h2>
            <button type="button" onClick={onMoreInCategory} className={ghostBtn + " px-3 py-1.5 text-sm"}>
              {t("shop.moreInCategory")}
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {related.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                user={user}
                onAddToCart={(pp) => onAddToCartQty(pp, 1, false)}
                onBuyNow={(pp) => onAddToCartQty(pp, 1, true)}
                onAddToMyStore={onAddToMyStore}
                inMyStore={myStoreIds.has(p.id)}
                onOpen={onOpenProduct}
              fallbackImage={fallbackImage} />
            ))}
          </div>
        </section>
      )}
      <ProductReviews productId={product.id} />
    </div>
  );
}

// Scroll the product list back to its top when the category changes.
// The #catalog bar itself must NOT be measured while it is stuck: a
// stuck sticky bar reports its current stuck position, so scrolling
// there moves nothing and the visitor stays at the bottom of the new
// list (that was the first attempt's bug, proven by two guest checks).
// Measure the first element below the bar instead (notice, loading,
// empty message, or product grid): it is not sticky, so its document
// position is exact, and the bar's own height is subtracted so the
// bar stays fully visible above it. Runs after a tick so the category
// change has re-rendered first: switching away from All unmounts the
// hero/collection/featured sections above, which moves everything
// below up. Module-level (not ShopView-local) so the drawer's category
// picks in App can use the same scroll.
function scrollCatalogToTop() {
  const bar = document.getElementById("catalog");
  const anchor = bar?.nextElementSibling as HTMLElement | null;
  if (!bar || !anchor) return;
  let top = 0;
  let node: HTMLElement | null = anchor;
  while (node) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 56;
  window.scrollTo({ top: Math.max(0, top - headerH - bar.offsetHeight - 16), behavior: "smooth" });
}

function ShopView({
  user,
  onNeedAuth,
  onBecomeSeller,
  onGoSeller,
  onGoCart,
  cartCount,
  category,
  onCategoryChange,
  search,
  onSearchChange,
  filterOpen,
  onFilterOpenChange,
  sortMode,
  onSortModeChange,
  priceMin,
  onPriceMinChange,
  priceMax,
  onPriceMaxChange,
}: {
  user: User;
  onNeedAuth: () => void;
  onBecomeSeller: () => void;
  onGoSeller: () => void;
  onGoCart: () => void;
  cartCount: number;
  category: string;
  onCategoryChange: (c: string) => void;
  search: string;
  onSearchChange: (s: string) => void;
  filterOpen: boolean;
  onFilterOpenChange: (open: boolean) => void;
  sortMode: "featured" | "priceAsc" | "priceDesc" | "discount";
  onSortModeChange: (m: "featured" | "priceAsc" | "priceDesc" | "discount") => void;
  priceMin: string;
  onPriceMinChange: (v: string) => void;
  priceMax: string;
  onPriceMaxChange: (v: string) => void;
}) {
  const { t, fmt, lang, currency } = useUi();
  const queryClient = useQueryClient();
  const setCategory = onCategoryChange;
  const setSearch = onSearchChange;
  // Product grid density: 2 or 3 columns, chosen beside the search box
  // and remembered for this visitor.
  const [gridCols, setGridCols] = useState<2 | 3>(() =>
    typeof localStorage !== "undefined" && localStorage.getItem(GRID_KEY) === "3" ? 3 : 2,
  );
  function changeGridCols(n: 2 | 3) {
    setGridCols(n);
    try { localStorage.setItem(GRID_KEY, String(n)); } catch { /* private mode */ }
  }
  const gridCls = gridCols === 3
    ? "mt-3 grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-5 xl:grid-cols-6"
    : "mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";
  const [notice, setNotice] = useState<string | null>(null);
  // Speed fix 2026-10-29: the main grid renders only the first 40
  // products; "Load more" reveals 40 more at a time. Featured, Fresh
  // Arrivals and collection cards are untouched, as are ordering,
  // filtering and counts.
  const [visibleCount, setVisibleCount] = useState(40);
  useEffect(() => { setVisibleCount(40); }, [category, search, sortMode, priceMin, priceMax]);
  // Site-wide store visit: once per visitor per day (localStorage day flag
  // + server-side UNIQUE guard). Failures are swallowed: counting must
  // never break the shop. Counts from the day this feature went live.
  useEffect(() => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      if (localStorage.getItem("sheinstore-visit-day") === today) return;
      let key = localStorage.getItem("sheinstore-visitor");
      if (!key) {
        key = (crypto as any).randomUUID ? (crypto as any).randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem("sheinstore-visitor", key);
      }
      localStorage.setItem("sheinstore-visit-day", today);
      api.recordStoreVisit({ visitorKey: key }).catch(() => {});
    } catch { /* visit counting is best-effort */ }
  }, []);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Added-to-cart confirmation: a floating bar pinned above the bottom
  // navigation, visible wherever the buyer has scrolled to — the old
  // inline notice sat at the top of the grid, so a buyer deep in the
  // list tapped "Add to Cart", saw nothing happen, and tapped again
  // (carts were found holding the same product at quantity 20+). The
  // bar names the product, shows the live cart count and carries a
  // View Cart button straight to the cart.
  const [cartToast, setCartToast] = useState<string | null>(null);
  const cartToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showCartToast(productName: string) {
    setCartToast(productName);
    if (cartToastTimer.current) clearTimeout(cartToastTimer.current);
    cartToastTimer.current = setTimeout(() => setCartToast(null), 5000);
  }

  const products = useQuery({
    queryKey: ["products", { category, search }],
    queryFn: () => api.listProducts({ category, search }),
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });
  // Per-visit catalog rotation (user request 2026-10-29): the main grid
  // starts at a random offset on every ShopView mount, so the products
  // on top move down and lower products come up on each new visit or
  // refresh. The seed is fixed for the mount, so the order stays stable
  // while browsing (a category/search change only swaps the data, it
  // never re-shuffles), and it is display-only - ids, prices, stock
  // and all actions are untouched. Featured / Fresh Arrivals /
  // Collections / hero keep their own defined orders.
  const [gridRotationSeed] = useState(() => Math.floor(Math.random() * 100000));
  const rotatedProducts = useMemo(() => {
    const list = products.data?.products ?? [];
    if (list.length < 2) return list;
    // Search results apni relevance order mein rahen; home + category
    // grid price-mix hai (bare/chhote sath sath, upar se hi).
    if (search.trim()) return list;
    return mixProductsByPrice(list, gridRotationSeed);
  }, [products.data, gridRotationSeed, search]);

  // Filter panel sorting + price range (2026-11-06): applied client-side
  // on the rotated grid list. "Featured" keeps the rotation order.
  const displayProducts = useMemo(() => {
    let list = rotatedProducts;
    const min = priceMin.trim() === "" ? NaN : toInr(Number(priceMin), currency);
    const max = priceMax.trim() === "" ? NaN : toInr(Number(priceMax), currency);
    if (!Number.isNaN(min)) list = list.filter((p) => p.buyerPrice >= min);
    if (!Number.isNaN(max)) list = list.filter((p) => p.buyerPrice <= max);
    if (sortMode === "priceAsc") return [...list].sort((a, b) => a.buyerPrice - b.buyerPrice);
    if (sortMode === "priceDesc") return [...list].sort((a, b) => b.buyerPrice - a.buyerPrice);
    if (sortMode === "discount") return [...list].sort((a, b) => {
      const da = a.oldPrice ? (a.oldPrice - a.buyerPrice) / a.oldPrice : 0;
      const db = b.oldPrice ? (b.oldPrice - b.buyerPrice) / b.oldPrice : 0;
      return db - da;
    });
    return list;
  }, [rotatedProducts, sortMode, priceMin, priceMax, currency]);
  function clearShopFilters() {
    onSortModeChange("featured");
    onPriceMinChange("");
    onPriceMaxChange("");
    setCategory("All");
  }

  const allProducts = useQuery({
    queryKey: ["products", { category: "All", search: "" }],
    queryFn: async () => {
      const data = await api.listProducts({ category: "All", search: "" });
      saveProductsCache(data);
      return data;
    },
    initialData: readProductsCache,
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });
  // Fresh Arrivals: 8 products rotated deterministically by the current
  // date, so the "New Today" selection genuinely changes every day.
  const freshArrivals = useMemo(() => {
    const list = allProducts.data?.products ?? [];
    if (list.length === 0) return [];
    const day = Math.floor(Date.now() / 86400000);
    const start = (day * 8) % list.length;
    const out: Product[] = [];
    for (let i = 0; i < Math.min(8, list.length); i += 1) {
      out.push(list[(start + i) % list.length]!);
    }
    return out;
  }, [allProducts.data]);
  // Category photo fallback for photo-less products (bulk products were
  // inserted without an image): the first real photo of the same category.
  const categoryPhoto = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of allProducts.data?.products ?? []) {
      const photo = resolveProductImage(p.imageAsset);
      if (!map[p.category] && photo) map[p.category] = photo;
    }
    return map;
  }, [allProducts.data]);

  // Partner Platforms marquee (2026-11-07): the DealX-style row of
  // platform tiles that auto-scrolls sideways at the top of the shop.
  // Logo marks are the platforms' own wordmarks/logotypes, drawn inline
  // (no logo file is hosted or hotlinked, so no third-party request):
  // Amazon's "a" + orange smile, Alibaba.com in white on brand orange,
  // AliExpress in brand orange, eBay in its four brand colours, SHEIN
  // in black. Tiles keep a fixed white (or brand-orange) background so
  // the marks stay true in light and dark mode. Tiles are plain
  // external links (new tab).
  const PARTNER_PLATFORMS = [
    { name: "Amazon", url: AMAZON_INDIA_URL, tileCls: "bg-white", icon: (<svg aria-hidden viewBox="0 0 24 24" className="h-9 w-9 shrink-0"><text x="12" y="16" textAnchor="middle" fontSize="16" fontWeight="800" fill="#000000" fontFamily="Georgia, 'Times New Roman', serif">a</text><path d="M4 17.5 Q12 21.5 20 17.5" fill="none" stroke="#FF9900" strokeWidth="1.6" strokeLinecap="round" /><path d="M20 17.5 L17.8 16.9 M20 17.5 L19.4 19.7" fill="none" stroke="#FF9900" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>) },
    { name: "Alibaba", url: ALIBABA_URL, tileCls: "border-[#FF6A00] bg-[#FF6A00]", icon: (<span className="text-[13px] font-extrabold tracking-tight text-white">Alibaba.com</span>) },
    { name: "AliExpress", url: ALIEXPRESS_URL, tileCls: "bg-white", icon: (<span className="font-display text-[15px] font-extrabold tracking-tight text-[#E62E04]">AliExpress</span>) },
    { name: "eBay", url: EBAY_URL, tileCls: "bg-white", icon: (<span className="text-[22px] font-extrabold leading-none tracking-tight"><span className="text-[#E53238]">e</span><span className="text-[#0064D2]">b</span><span className="text-[#F5AF02]">a</span><span className="text-[#86B817]">y</span></span>) },
    { name: "SHEIN", url: SHEIN_INDIA_URL, tileCls: "bg-white", icon: (<span className="font-display text-[17px] font-extrabold tracking-[0.15em] text-black">SHEIN</span>) },
  ];
  // One half of the marquee track: the set repeated 4x so a half is
  // wider than any viewport and the -50% loop stays seamless.
  const partnerTiles = [...PARTNER_PLATFORMS, ...PARTNER_PLATFORMS, ...PARTNER_PLATFORMS, ...PARTNER_PLATFORMS];

  // Premium homepage hero rotation (user request 2026-10-28): the
  // hero photo cycles through every product with a real photo,
  // changing every 10 seconds continuously (loops back to the start).
  // The headline stays the store's; only the featured product photo
  // — and the detail page its click opens — rotates.
  // Shuffle (2026-11-05): the old code always started at index 0 and
  // cycled in the same fixed order, so every page open showed the same
  // first products again and again. The order below is shuffled once
  // when the pool loads, so each open starts on a different product
  // and follows a different sequence, with no repeats until the whole
  // pool has been shown.
  const heroProducts = useMemo(() => {
    const list = allProducts.data?.products ?? [];
    return list.filter((p) => resolveProductImage(p.imageAsset) !== undefined);
  }, [allProducts.data]);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroOrder, setHeroOrder] = useState<number[]>([]);
  useEffect(() => {
    if (heroProducts.length < 2) return;
    setHeroOrder((prev) => {
      if (prev.length === heroProducts.length) return prev;
      const arr = heroProducts.map((_, i) => i);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    });
  }, [heroProducts.length]);
  useEffect(() => {
    if (heroProducts.length < 2) return;
    const id = window.setInterval(() => setHeroIndex((i) => (i + 1) % heroProducts.length), 5000);
    return () => window.clearInterval(id);
  }, [heroProducts.length]);
  const heroSlot = heroOrder.length > 0 ? heroOrder[heroIndex % heroOrder.length] : heroIndex;
  const heroProduct = heroProducts.length > 0 ? heroProducts[heroSlot % heroProducts.length] : undefined;
  // Hero spotlight transition (2026-10-30): the previous product stays
  // mounted for 850 ms so it can arc out while the new one arcs in.
  // Timing, data source and click behaviour are untouched.
  const [heroPrev, setHeroPrev] = useState<Product | null>(null);
  const prevHeroRef = useRef<Product | undefined>(undefined);
  useEffect(() => {
    const prev = prevHeroRef.current;
    prevHeroRef.current = heroProduct;
    if (prev && heroProduct && prev.id !== heroProduct.id) {
      setHeroPrev(prev);
      const t = window.setTimeout(() => setHeroPrev(null), 620);
      return () => window.clearTimeout(t);
    }
  }, [heroProduct]);
  // Shop by collection: only categories that actually have products and
  // a real photo, headline categories first, then by size — capped at 6
  // cards (the headline six), back to the pre-2026-11-07 count at the
  // owner's request: 10 cards felt too many (2026-11-07).
  const collectionCards = useMemo(() => {
    const list = allProducts.data?.products ?? [];
    if (list.length === 0) return [];
    const counts: Record<string, number> = {};
    for (const p of list) counts[p.category] = (counts[p.category] ?? 0) + 1;
    const preferred = ["Fashion", "Bags", "Electronics", "Home & Kitchen", "Beauty", "Shoes"];
    const cats = Object.keys(counts).filter((c) => categoryPhoto[c]);
    cats.sort((a, b) => {
      const pa = preferred.indexOf(a);
      const pb = preferred.indexOf(b);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      return counts[b]! - counts[a]!;
    });
    return cats.slice(0, 6).map((c) => ({ category: c, photo: categoryPhoto[c]! }));
  }, [allProducts.data, categoryPhoto]);
  // Featured: biggest real discounts first, topped up with the rest, plus
  // the day's Fresh Arrivals (the "New Today" section was removed
  // 2026-10-30 and its products moved into this row, so they still show
  // here — with their NEW badge). Prices and discounts come only from data.
  const freshIds = useMemo(() => new Set(freshArrivals.map((p) => p.id)), [freshArrivals]);
  const featuredProducts = useMemo(() => {
    const list = allProducts.data?.products ?? [];
    if (list.length === 0) return [];
    const disc = (p: Product) =>
      p.oldPrice && p.oldPrice > p.buyerPrice
        ? Math.round((1 - p.buyerPrice / p.oldPrice) * 100)
        : 0;
    const discounted = [...list].filter((p) => disc(p) > 0).sort((a, b) => disc(b) - disc(a));
    const rest = list.filter((p) => disc(p) === 0);
    // Featured row bhi price-mix: bare/chhote sath, sirf discount order nahi.
    const pool = [...discounted.slice(0, 40), ...rest.slice(0, 20)];
    const base = mixProductsByPrice(pool, gridRotationSeed + 7).slice(0, 8);
    const seen = new Set(base.map((p) => p.id));
    return mixProductsByPrice([...base, ...freshArrivals.filter((p) => !seen.has(p.id))], gridRotationSeed + 11);
  }, [allProducts.data, freshArrivals, gridRotationSeed]);
  // Homepage section jumps (the sections only render on All + no search,
  // so reset the filter first when coming from a filtered view).
  function goCollections() {
    const scroll = () =>
      document.getElementById("shop-collections")?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (category !== "All" || search.trim()) {
      setCategory("All");
      setSearch("");
      window.setTimeout(scroll, 120);
    } else {
      scroll();
    }
  }
  function goCategory(cat: string) {
    setCategory(cat);
    window.setTimeout(scrollCatalogToTop, 120);
  }

  const sellerPicks = useQuery({
    queryKey: ["seller-products", user?.id],
    queryFn: () => api.listSellerProducts({ sellerId: user!.id }),
    enabled: user?.role === "seller",
  });
  const myStoreIds = useMemo(
    () => new Set((sellerPicks.data?.products ?? []).map((p) => p.id)),
    [sellerPicks.data],
  );

  function flash(msg: string) {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 2600);
  }

  const addToCart = useMutation({
    mutationFn: (p: Product) =>
      api.addToCart({ buyerId: user!.id, productId: p.id }),
    onSuccess: (_r, p) => {
      queryClient.invalidateQueries({ queryKey: ["cart"] });
      showCartToast(p.name);
    },
    onError: (e) => flash(String(e)),
  });

  // Sellers add products to their own store FROM THE SHOP (restored
  // at the owner's request): the same addToMyStore action the seller
  // dashboard uses. The added product then appears ONLY in the
  // seller's Products tab (with Remove) — the Products tab itself no
  // longer carries an add-catalog, so there is no duplication.
  const addToMyStore = useMutation({
    mutationFn: (p: Product) =>
      api.addToMyStore({ sellerId: user!.id, productId: p.id }),
    onSuccess: (r, p) => {
      queryClient.invalidateQueries({ queryKey: ["seller-products"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["seller-plan"] });
      if (r.limitReached) {
        flash(t("plan.limitReached").replace("{plan}", r.limitPlan === "growth" ? t("plan.growth") : t("plan.free")).replace("{limit}", r.limitPlan === "growth" ? "500" : "100"));
        return;
      }
      flash(
        r.alreadyAdded
          ? `${p.name} — ${t("shop.alreadyInStore")}`
          : `${p.name} ${t("shop.addedToStore")} ${fmt(p.profitAmount)} ${t("shop.perSale")}`,
      );
    },
    onError: (e) => flash(String(e)),
  });

  function handleAddToMyStore(p: Product) {
    if (!user) {
      onNeedAuth();
      return;
    }
    if ((user as any).accountFrozen) { flash(t("freeze.planFrozen")); return; }
    addToMyStore.mutate(p);
  }

  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  // Scroll restore (2026-11-29): the shop grid unmounts while a product
  // detail is open, so the grid's scroll position is saved when a product
  // opens and restored when the visitor comes back -- otherwise back
  // always lands at the top of the home page.
  const savedShopScrollRef = useRef<number | null>(null);
  const skipShopRestoreRef = useRef(false);
  useEffect(() => {
    if (detailProduct) {
      window.scrollTo(0, 0);
      return;
    }
    const saved = savedShopScrollRef.current;
    savedShopScrollRef.current = null;
    if (skipShopRestoreRef.current) {
      skipShopRestoreRef.current = false;
      window.scrollTo(0, 0);
      return;
    }
    if (saved !== null) {
      requestAnimationFrame(() => window.scrollTo(0, saved));
    }
  }, [detailProduct]);
  // Mobile back button: opening a product pushes a history entry, so
  // the phone's back button walks back through opened products to the
  // shop grid instead of closing the website (the detail is an
  // in-page view — without an entry the URL never changes and back
  // exits the app entirely).
  function openDetail(p: Product) {
    // Save the grid position only when coming from the grid (not when
    // hopping between related products inside a detail).
    if (!detailProduct) savedShopScrollRef.current = window.scrollY;
    try { window.history.pushState({ productDetail: p.id }, ""); } catch { /* history unavailable */ }
    setDetailProduct(p);
  }
  function closeDetail() {
    try {
      if (window.history.state && (window.history.state as any).productDetail) window.history.back();
      else setDetailProduct(null);
    } catch { setDetailProduct(null); }
  }
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const id = (e.state as any)?.productDetail as number | undefined;
      if (id) {
        const found = (allProducts.data?.products ?? []).find((p) => p.id === id)
          ?? (products.data?.products ?? []).find((p) => p.id === id);
        setDetailProduct(found ?? null);
      } else {
        setDetailProduct(null);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [allProducts.data, products.data]);
  async function handleAddToCartQty(p: Product, qty: number, buyNow: boolean) {
    if (!user) {
      onNeedAuth();
      return;
    }
    try {
      const cart = await api.getCart({ buyerId: user.id });
      const existing = (cart.items ?? []).find((it) => it.product.id === p.id)?.qty ?? 0;
      if (existing === 0) await api.addToCart({ buyerId: user.id, productId: p.id });
      await api.setCartQty({
        buyerId: user.id,
        productId: p.id,
        qty: Math.min(existing + qty, Math.max(1, Math.min(p.stock, 99))),
      });
      queryClient.invalidateQueries({ queryKey: ["cart"] });
      showCartToast(p.name);
      if (buyNow) onGoCart();
    } catch (e) {
      flash(String(e));
    }
  }

  function handleAddToCart(p: Product) {
    if (!user) {
      onNeedAuth();
      return;
    }
    addToCart.mutate(p);
  }

  // Premium trust icons: original 24×24 outline line-art (no emojis).
  const trustIconProps = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "h-6 w-6",
    "aria-hidden": true,
  };
  const trustItems = [
    {
      icon: (<svg {...trustIconProps}><path d="M12 3 5 6v6c0 4 3 6.5 7 9 4-2.5 7-5 7-9V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg>),
      title: t("trust.verified.t"),
      text: t("trust.verified.d"),
    },
    {
      icon: (<svg {...trustIconProps}><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6.5 9.5h.01M17.5 14.5h.01" /></svg>),
      title: t("trust.cod.t"),
      text: t("trust.cod.d"),
    },
    {
      icon: (<svg {...trustIconProps}><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3.1-.4-4.4-1.2L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z" /></svg>),
      title: t("trust.live.t"),
      text: t("trust.live.d"),
    },
    {
      icon: (<svg {...trustIconProps}><path d="M3 12V4h8l9 9-8 8-9-9Z" /><circle cx="8" cy="9" r="1.5" /></svg>),
      title: t("trust.prices.t"),
      text: t("trust.prices.d"),
    },
  ];

  if (detailProduct) {
    const related = mixProductsByPrice(
      (allProducts.data?.products ?? []).filter((p) => p.category === detailProduct.category && p.id !== detailProduct.id),
      gridRotationSeed + detailProduct.id,
    ).slice(0, 8);
    return (
      <ProductDetail
        key={detailProduct.id}
        product={detailProduct}
        fallbackImage={detailProduct ? categoryPhoto[detailProduct.category] : undefined}
        user={user}
        onBack={closeDetail}
        onAddToCartQty={handleAddToCartQty}
        onAddToMyStore={handleAddToMyStore}
        inMyStore={myStoreIds.has(detailProduct.id)}
        myStoreIds={myStoreIds}
        related={related}
        onOpenProduct={openDetail}
        onMoreInCategory={() => {
          setCategory(detailProduct.category);
          // New filtered grid -- start at the top, don't restore the old spot.
          skipShopRestoreRef.current = true;
          closeDetail();
        }}
      />
    );
  }

  return (
    <div>
      {/* Premium editorial hero: large real product photo on one side,
          serif headline + Explore button on the other; stacks on mobile. */}
      <section aria-label={t("hero.title")} className="hero-panel grid items-center gap-4 py-4 sm:py-10 md:grid-cols-2 md:gap-10">
        <div className="order-2 md:order-1">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--gold)]">
            {t("daily.badge")}
          </p>
          <h2 className="mt-2 font-display text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--text)] sm:text-5xl">
            {t("hero.title")}
          </h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[var(--dim)] sm:text-base">
            {t("hero.sub")}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={goCollections}
              className="rounded-xl bg-[var(--gold)] px-6 py-3 text-base font-bold text-[var(--gold-ink)] shadow-sm"
            >
              {t("explore.btn")}
            </button>
            {user?.role === "seller" && (
              <button
                type="button"
                onClick={onGoSeller}
                className="hero-seller-link px-2 py-2 text-sm font-bold text-[var(--accent)]"
              >
                {t("hero.sellerCta")}
              </button>
            )}
          </div>
        </div>
        {heroProduct && (
          <button
            type="button"
            onClick={() => openDetail(heroProduct)}
            aria-label={heroProduct.name}
            className="order-1 w-full md:order-2"
          >
            <span className="relative block overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
              {heroPrev && heroPrev.id !== heroProduct.id && (
                <span key={`hero-out-${heroPrev.id}`} aria-hidden="true" className="hero-spot-out absolute inset-0 z-0 block">
                  <span className="block aspect-[4/3] md:aspect-[4/5]">
                    <ProductImage
                      product={heroPrev}
                      fallbackSrc={categoryPhoto[heroPrev.category]}
                    />
                  </span>
                </span>
              )}
              <span key={heroProduct.id} className="hero-spot-in relative z-10 block">
                <span className="block aspect-[4/3] md:aspect-[4/5]">
                  <ProductImage
                    product={heroProduct}
                    fallbackSrc={categoryPhoto[heroProduct.category]}
                  />
                </span>
              </span>
              
            </span>
          </button>
        )}
      </section>

      {category === "All" && !search.trim() && (
        <section aria-label={t("part.title")} className="mt-6">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
            {t("part.title")}
          </h2>
          {/* Auto-scrolling platform tiles: same seamless-loop pattern as
              the Featured marquee (two identical halves, -50% shift,
              pauses on hover/focus, static under reduced motion). */}
          <div className="feat-marquee mt-4 overflow-hidden">
            <div className="feat-marquee-track flex w-max">
              {[0, 1].map((half) => (
                <div key={half} className="flex gap-3 pr-3" aria-hidden={half === 1}>
                  {partnerTiles.map((p, i) => (
                    <a
                      key={`${half}-${i}`}
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      tabIndex={half === 1 ? -1 : undefined}
                      aria-label={p.name}
                      className={`flex w-[120px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--border)] px-3 py-4 text-center shadow-sm transition-shadow hover:shadow-md ${p.tileCls}`}
                    >
                      <span aria-hidden className="flex h-9 items-center justify-center">{p.icon}</span>
                      <span className="font-display text-sm font-bold text-[var(--text)]">{p.name}</span>
                    </a>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-sm">
        <p className="text-[13px] font-semibold text-[var(--text)]">{t("daily.explore")}</p>
      </div>

      {category === "All" && !search.trim() && collectionCards.length > 0 && (
        <section
          id="shop-collections"
          aria-label={t("coll.title")}
          className="mt-10 scroll-mt-[calc(var(--header-h,3.5rem)+1rem)]"
        >
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)]">
            {t("coll.title")}
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("coll.sub")}</p>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            {collectionCards.map((c) => (
              <button
                key={c.category}
                type="button"
                onClick={() => goCategory(c.category)}
                aria-label={`${trCategory(lang, c.category)}`}
                className="coll-card group overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg"
              >
                <span className="block aspect-[4/3] overflow-hidden">
                  <img
                    src={c.photo}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </span>
                <span className="flex items-baseline justify-between gap-2 px-4 py-2.5">
                  <span className="font-display text-base font-bold text-[var(--text)]">
                    {trCategory(lang, c.category)}
                  </span>
                  <span aria-hidden className="text-[var(--gold)] opacity-0 transition-opacity group-hover:opacity-100">→</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {category === "All" && !search.trim() && featuredProducts.length > 0 && (
        <section aria-label={t("feat.title")} className="mt-12">
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)]">
            {t("feat.title")}
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("feat.sub")}</p>
          {/* Featured marquee: continuous right-to-left scroll, looping
              seamlessly. Only this row animates; the second copy is
              aria-hidden + inert so each product is met once. */}
          <div className="feat-marquee mt-5 overflow-hidden">
            <div className="feat-marquee-track flex w-max">
              <div className="flex gap-3 pr-3">
                {featuredProducts.map((p) => (
                  <div key={p.id} className="relative w-[240px] shrink-0 sm:w-[280px] [&>article]:h-full">
                    {freshIds.has(p.id) && (
                      <span className="absolute left-2 top-2 z-10 rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-display text-[11px] font-bold text-[var(--accent-ink)]">
                        {t("fresh.badge")}
                      </span>
                    )}
                    <ProductCard
                      product={p}
                      user={user}
                      onAddToCart={handleAddToCart}
                      onBuyNow={(pp) => handleAddToCartQty(pp, 1, true)}
                      onOpen={openDetail}
                      onAddToMyStore={handleAddToMyStore}
                      inMyStore={myStoreIds.has(p.id)}
                      fallbackImage={categoryPhoto[p.category]}
                    />
                  </div>
                ))}
              </div>
              <div className="flex gap-3 pr-3" aria-hidden="true" inert>
                {featuredProducts.map((p) => (
                  <div key={`feat-dup-${p.id}`} className="relative w-[240px] shrink-0 sm:w-[280px] [&>article]:h-full">
                    {freshIds.has(p.id) && (
                      <span className="absolute left-2 top-2 z-10 rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-display text-[11px] font-bold text-[var(--accent-ink)]">
                        {t("fresh.badge")}
                      </span>
                    )}
                    <ProductCard
                      product={p}
                      user={user}
                      onAddToCart={handleAddToCart}
                      onBuyNow={(pp) => handleAddToCartQty(pp, 1, true)}
                      onOpen={openDetail}
                      onAddToMyStore={handleAddToMyStore}
                      inMyStore={myStoreIds.has(p.id)}
                      fallbackImage={categoryPhoto[p.category]}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      <div
        id="catalog"
        className="sticky z-30 -mx-3 mt-3 scroll-mt-[calc(var(--header-h,3.5rem)+1rem)] bg-[var(--bg)] px-3 py-2 min-[400px]:-mx-4 min-[400px]:px-4"
        style={{ top: "var(--header-h, 44px)" }}
      >
        <div
          className="scrollbar-none flex gap-2 overflow-x-auto pb-1"
          role="group"
          aria-label="Filter by category"
        >
          {CATEGORIES.map((c) => (
            <Chip
              key={c}
              active={category === c}
              onClick={() => goCategory(c)}
              label={`Category ${c}`}
            >
              {trCategory(lang, c)}
            </Chip>
          ))}
        </div>
        <div className="mt-2 flex items-stretch gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-1">
            <span className="sr-only">Search products</span>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("shop.searchPlaceholder")}
              className={`${inputCls} min-w-0 flex-1`}
              aria-label="Search products"
            />
            {search && (
              <button type="button" aria-label={t("shop.clearSearch")} onClick={() => setSearch("")} className="shrink-0 px-2 text-lg font-bold leading-none text-[var(--dim)]">×</button>
            )}
          </label>
          <div className="flex shrink-0 overflow-hidden rounded-lg border border-[var(--border)]" role="group" aria-label="Product grid view">
            <button
              type="button"
              aria-label={t("shop.grid2")}
              aria-pressed={gridCols === 2}
              onClick={() => changeGridCols(2)}
              className={`px-3 font-display text-sm font-bold ${gridCols === 2 ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
            >
              ▦ 2
            </button>
            <button
              type="button"
              aria-label={t("shop.grid3")}
              aria-pressed={gridCols === 3}
              onClick={() => changeGridCols(3)}
              className={`px-3 font-display text-sm font-bold ${gridCols === 3 ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
            >
              ▦ 3
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm font-medium text-[var(--text)]"
        >
          {notice}
        </p>
      )}

      {products.isPending && (
        <div className={gridCls} aria-label={t("shop.loading")} role="status">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="animate-pulse overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
              <div className="aspect-square bg-[var(--surface-alt)]" />
              <div className="space-y-2 p-3"><div className="h-3 rounded bg-[var(--surface-alt)]" /><div className="h-3 w-2/3 rounded bg-[var(--surface-alt)]" /><div className="h-8 rounded-lg bg-[var(--surface-alt)]" /></div>
            </div>
          ))}
        </div>
      )}
      {products.error && (
        <p className="py-10 text-center text-rose-600">{t("shop.loadError")}</p>
      )}
      {products.data && products.data.products.length === 0 && (
        <p className="py-10 text-center text-[var(--dim)]">{t("shop.empty")}</p>
      )}
      {products.data && products.data.products.length > 0 && displayProducts.length > 0 && (
        <div className={gridCls}>
          {displayProducts.slice(0, visibleCount).map((p) => (
            <ProductCard
              key={p.id}
              product={p}
              user={user}
              onAddToCart={handleAddToCart}
              onBuyNow={(p) => handleAddToCartQty(p, 1, true)}
              onOpen={openDetail}
              onAddToMyStore={handleAddToMyStore}
              inMyStore={myStoreIds.has(p.id)}
              fallbackImage={categoryPhoto[p.category]} dense={gridCols === 3}
            />
          ))}
        </div>
      )}
      {products.data && products.data.products.length > 0 && displayProducts.length === 0 && (
        <div className="py-10 text-center">
          <p className="text-[var(--dim)]">{t("filt.noMatch")}</p>
          <button type="button" onClick={clearShopFilters} className="mt-3 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--accent-ink)]">{t("filt.clear")}</button>
        </div>
      )}
      {products.data && displayProducts.length > visibleCount && (
        <div className="mt-4 text-center">
          <button type="button" onClick={() => setVisibleCount((n) => Math.min(displayProducts.length, n + 40))} className={primaryBtn + " px-5 py-2.5"}>{t("shop.loadMore")}</button>
        </div>
      )}

      {/* Filter panel (2026-11-06): sort + price range + category. Bottom
          sheet on phones, right drawer on desktop. Applies live; the
          Show button only closes it. */}
      {filterOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={t("filt.title")}>
          <button type="button" aria-label={t("filt.close")} onClick={() => onFilterOpenChange(false)} className="absolute inset-0 h-full w-full bg-black/40" />
          <div className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:left-auto sm:right-0 sm:top-0 sm:h-full sm:max-h-none sm:w-[400px] sm:rounded-l-3xl sm:rounded-tr-none">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[var(--text)]">{t("filt.title")}</h2>
              <button type="button" aria-label={t("filt.close")} onClick={() => onFilterOpenChange(false)} className="rounded-full px-3 py-1 text-lg font-bold text-[var(--dim)] hover:bg-[var(--surface-alt)]">×</button>
            </div>
            <div className="mt-5">
              <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--dim)]">{t("filt.sort")}</h3>
              <div className="mt-2 grid gap-2">
                {([
                  ["featured", "filt.featured"],
                  ["priceAsc", "filt.priceAsc"],
                  ["priceDesc", "filt.priceDesc"],
                  ["discount", "filt.discount"],
                ] as const).map(([mode, key]) => (
                  <button key={mode} type="button" aria-pressed={sortMode === mode} onClick={() => onSortModeChange(mode)} className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-semibold ${sortMode === mode ? "border-[var(--gold)] bg-[var(--surface-alt)] text-[var(--accent)]" : "border-[var(--border)] text-[var(--text)]"}`}>
                    <span aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${sortMode === mode ? "border-[var(--gold)] bg-[var(--gold)]" : "border-[var(--dim)]"}`}>{sortMode === mode ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}</span>
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-6">
              <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--dim)]">{t("filt.price")}</h3>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-semibold text-[var(--dim)]">{t("filt.min")} ({currency === "INR" ? "₹ INR" : currency === "USD" ? "$ USD" : "USDT"})</span>
                  <input type="number" inputMode="numeric" min={0} value={priceMin} onChange={(e) => onPriceMinChange(e.target.value)} placeholder="0" className={`${inputCls} mt-1 w-full`} aria-label={t("filt.min")} />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-[var(--dim)]">{t("filt.max")} ({currency === "INR" ? "₹ INR" : currency === "USD" ? "$ USD" : "USDT"})</span>
                  <input type="number" inputMode="numeric" min={0} value={priceMax} onChange={(e) => onPriceMaxChange(e.target.value)} placeholder="—" className={`${inputCls} mt-1 w-full`} aria-label={t("filt.max")} />
                </label>
              </div>
            </div>
            <div className="mt-6">
              <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--dim)]">{t("filt.category")}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {CATEGORIES.map((c) => (
                  <Chip key={c} active={category === c} onClick={() => goCategory(c)} label={`Category ${c}`}>{trCategory(lang, c)}</Chip>
                ))}
              </div>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button type="button" onClick={clearShopFilters} className="shrink-0 px-3 py-2.5 text-sm font-bold text-[var(--dim)] hover:text-[var(--accent)]">{t("filt.clear")}</button>
              <button type="button" onClick={() => onFilterOpenChange(false)} className={primaryBtn + " flex-1 px-5 py-3"}>{t("filt.show")}</button>
            </div>
          </div>
        </div>
      )}

      <CustomerReviewsCarousel />

      {/* The "Shop from Other Platforms" external section is NOT
          rendered on the shop/home page any more (owner's request):
          the shop shows only the store's own catalog products. The
          external products data and the Admin management stay intact
          (ExternalProductsPage below) so the section can be restored
          later if the owner asks. */}

      <section className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h3 className="font-display text-lg font-bold text-[var(--text)]">
          {t("how.title")}
        </h3>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("how.sub")}</p>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2">
            {t("how.base")} <strong className="font-display">{fmt(1000)}</strong>
          </p>
          <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2">
            {t("how.profit")} <strong className="font-display">{fmt(200)}</strong>
          </p>
          <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2">
            {t("how.buyer")} <strong className="font-display">{fmt(1200)}</strong> —{" "}
            {t("how.toSeller")} {fmt(200)} {t("how.profitWord")}
          </p>
        </div>
      </section>

      {/* Seller program: elegant intro; profit detail stays in the
          seller's own dashboard and the How-it-works example below.
          Hidden for admins: no seller signup is offered to admins. */}
      {user?.role !== "admin" && (
      <section
        aria-label={user?.role === "seller" ? t("acc.sellerDash") : t("menu.becomeSeller")}
        className="mt-12 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-10"
      >
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            {user?.role === "seller" ? t("acc.sellerDash") : t("menu.becomeSeller")}
          </h2>
          <p className="mt-3 text-base leading-relaxed text-[var(--dim)]">
            {t("seller.sub")}
          </p>
          <button
            type="button"
            onClick={() => (user?.role === "seller" ? onGoSeller() : user?.role === "buyer" ? onBecomeSeller() : onNeedAuth())}
            className="mt-6 rounded-xl bg-[var(--accent)] px-6 py-3 text-base font-bold text-[var(--accent-ink)] shadow-sm"
          >
            {user?.role === "seller" ? t("hero.sellerCta") : t("menu.becomeSeller")}
          </button>
        </div>
      </section>
      )}

      <section className="mt-12 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
        <h3 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
          {t("trust.title")}
        </h3>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {trustItems.map((item) => (
            <div key={item.title} className="flex gap-3">
              <span
                aria-hidden
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-strong)]"
              >
                {item.icon}
              </span>
              <div>
                <p className="font-display text-sm font-bold text-[var(--text)]">
                  {item.title}
                </p>
                <p className="mt-0.5 text-sm text-[var(--dim)]">{item.text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {cartToast && (
        <div
          role="status"
          className="fixed inset-x-3 bottom-[4.75rem] z-50 mx-auto flex max-w-xl items-center gap-3 rounded-xl bg-[var(--accent)] px-4 py-3 text-[var(--accent-ink)] shadow-xl sm:bottom-6"
        >
          <span aria-hidden className="flex leading-none">✓</span>
          <p className="min-w-0 flex-1 text-sm font-semibold leading-snug">
            <span className="line-clamp-1">{cartToast}</span>
            {t("shop.addedToCart")}
            {cartCount > 0 ? ` · ${cartCount} ${t("shop.inYourCart")}` : ""}
          </p>
          <button
            type="button"
            onClick={() => { setCartToast(null); onGoCart(); }}
            aria-label={t("shop.viewCart")}
            className="shrink-0 rounded-lg bg-[var(--surface)] px-3 py-2 font-display text-[13px] font-bold text-[var(--accent-strong)]"
          >
            {t("shop.viewCart")} →
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------- Shop from Other Platforms (external) ------------------ */

function ExternalProductCard({ product }: { product: ExternalProduct }) {
  const { t, fmt, lang } = useUi();
  const initial = (product.brand || product.merchant || product.name).charAt(0).toUpperCase();
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm transition-shadow hover:shadow-lg">
      <div className="flex aspect-[4/3] items-center justify-center bg-[var(--surface-alt)]">
        <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent-soft)] font-display text-3xl font-extrabold text-[var(--accent)]">
          {initial}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
          {trCategory(lang, product.category)} · {t("ext.soldOn")} {product.merchant}
        </p>
        <h4 className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--text)]">
          {product.name}
        </h4>
        <p className="text-xs text-[var(--dim)]">
          {t("ext.brand")}: <strong className="text-[var(--text)]">{product.brand}</strong>
        </p>
        <p className="mt-auto pt-1 font-display text-lg font-bold leading-none text-[var(--text)]">
          {fmt(product.priceInr)}
        </p>
        <a
          href={product.productUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`${t("ext.viewOn")} ${product.merchant}: ${product.name}`}
          className={goldBtn + " mt-2 block w-full px-2 py-2 text-center"}
        >
          {t("ext.viewOn")} {product.merchant} ↗
        </a>
      </div>
    </article>
  );
}

// Clearly separated section of products sold on OTHER websites. These
// cards link out to the merchant's own product page (new tab) — there
// is deliberately no Add to Cart / checkout / profit here, and these
// products never enter the main catalog. When the Admin switches the
// section OFF (settings), it renders nothing for visitors.
function ExternalProductsSection() {
  const { t, lang } = useUi();
  const [extCategory, setExtCategory] = useState("All");
  const ext = useQuery({
    queryKey: ["external-products"],
    queryFn: () => api.listExternalProducts({}),
  });
  if (ext.isPending) return null;
  if (!ext.data || !ext.data.enabled) return null;
  const all = ext.data.products;
  if (all.length === 0) return null;
  const cats = ["All", ...Array.from(new Set(all.map((p) => p.category)))];
  const shown = extCategory === "All" ? all : all.filter((p) => p.category === extCategory);
  return (
    <section id="external-products" className="mt-8 rounded-2xl border-2 border-[var(--gold)]/50 bg-[var(--surface)] p-4 sm:p-5" aria-label={t("ext.title")}>
      <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">
        🌐 {t("ext.title")}
      </h3>
      <p className="mt-1.5 max-w-2xl text-sm leading-snug text-[var(--dim)]">{t("ext.note")}</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter external products by category">
        {cats.map((c) => (
          <Chip key={c} active={extCategory === c} onClick={() => setExtCategory(c)} label={`External category ${c}`}>
            {c === "All" ? t("cat.All") : trCategory(lang, c)}
          </Chip>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--dim)]">{t("ext.empty")}</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((p) => (
            <ExternalProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  );
}

// Full-page view of the same section (reached from the drawer menu).
function ExternalProductsPage() {
  const { t } = useUi();
  const ext = useQuery({
    queryKey: ["external-products"],
    queryFn: () => api.listExternalProducts({}),
  });
  if (ext.isPending) {
    return <p className="py-10 text-center text-[var(--dim)]">{t("shop.loading")}</p>;
  }
  if (!ext.data?.enabled) {
    return <EmptyState title={t("ext.title")} text={t("ext.off")} />;
  }
  return (
    <div>
      <ExternalProductsSection />
    </div>
  );
}

/* ------------------------------ Cart / Orders ----------------------------- */

function CartView({
  user,
  onCheckout,
  onShop,
}: {
  user: User;
  onCheckout: () => void;
  onShop: () => void;
}) {
  const { t, fmt } = useUi();
  const queryClient = useQueryClient();
  const cart = useQuery({
    queryKey: ["cart", user?.id],
    queryFn: () => api.getCart({ buyerId: user!.id }),
    enabled: !!user && user.role === "buyer",
  });
  const setQty = useMutation({
    mutationFn: (args: { productId: number; qty: number }) =>
      api.setCartQty({ buyerId: user!.id, ...args }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cart"] }),
  });

  if (!user) {
    return <EmptyState title={t("cart.signInT")} text={t("cart.signInD")} />;
  }
  if (user.role !== "buyer") {
    return <EmptyState title={t("cart.buyerOnlyT")} text={t("cart.buyerOnlyD")} />;
  }
  if (cart.isPending)
    return <p className="py-10 text-center text-[var(--dim)]">{t("cart.loading")}</p>;
  const items = cart.data?.items ?? [];
  const total = items.reduce((s, it) => s + it.product.buyerPrice * it.qty, 0);
  if (items.length === 0) {
    return (
      <EmptyState
        title={t("cart.emptyT")}
        text={t("cart.emptyD")}
        actionLabel={t("cart.browse")}
        onAction={onShop}
      />
    );
  }
  return (
    <div>
      <h2 className="font-display text-2xl font-bold text-[var(--text)]">{t("cart.title")}</h2>
      <div className="mt-4 flex flex-col gap-3">
        {items.map(({ product, qty }) => (
          <div
            key={product.id}
            className="flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg">
              <ProductImage product={product} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 text-sm font-semibold text-[var(--text)]">
                {product.name}
              </h3>
              <p className="mt-0.5 font-display font-bold text-[var(--text)]">
                {fmt(product.buyerPrice)}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  aria-label={`Decrease quantity of ${product.name}`}
                  disabled={setQty.isPending} className="h-10 w-10 shrink-0 rounded-md border border-[var(--border)] font-bold disabled:opacity-50"
                  onClick={() => setQty.mutate({ productId: product.id, qty: qty - 1 })}
                >
                  −
                </button>
                <span aria-label={`Quantity of ${product.name}`} className="min-w-6 text-center font-semibold">
                  {qty}
                </span>
                <button
                  type="button"
                  aria-label={`Increase quantity of ${product.name}`}
                  disabled={setQty.isPending} className="h-10 w-10 shrink-0 rounded-md border border-[var(--border)] font-bold disabled:opacity-50"
                  onClick={() => setQty.mutate({ productId: product.id, qty: qty + 1 })}
                >
                  +
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${product.name} from cart`}
                  disabled={setQty.isPending} className="ml-auto -my-1 px-2 py-2 text-sm font-medium text-rose-600 disabled:opacity-50"
                  onClick={() => setQty.mutate({ productId: product.id, qty: 0 })}
                >
                  {t("cart.remove")}
                </button>
              </div>
            </div>
            <p className="shrink-0 text-right font-display text-sm font-bold text-[var(--text)]">
              {fmt(product.buyerPrice * qty)}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap justify-between gap-2 text-base">
          <span className="text-[var(--dim)]">{t("cart.total")}</span>
          <strong className="font-display text-xl text-[var(--text)]">{fmt(total)}</strong>
        </div>
        <p className="mt-1 text-xs text-[var(--dim)]">{t("cart.deliveryNote")}</p>
        <button type="button" onClick={onCheckout} className={goldBtn + " mt-3 w-full"}>
          {t("cart.checkout")}
        </button>
      </div>
    </div>
  );
}

function CheckoutView({
  user,
  onDone,
  onCart,
}: {
  user: User;
  onDone: () => void;
  onCart: () => void;
}) {
  const { t, fmt } = useUi();
  const queryClient = useQueryClient();
  // Delivery details follow the buyer's OWN country (chosen at signup):
  // their phone format, their provinces/states, their postal-code
  // length. The old form hardcoded India (Maharashtra, 10-digit mobile,
  // 6-digit PIN), which made checkout impossible for foreign buyers.
  const country = user?.country ?? null;
  const regions = regionsFor(country);
  const postalLen = postalLengthFor(country);
  const regionLabel = country === "India" ? t("co.state") : t("co.region");
  const postalLabel = country === "India" ? t("co.pin") : t("co.postal");
  const [form, setForm] = useState({
    customerName: user?.name ?? "",
    phone: nationalPhonePart(user?.phone, country),
    address: "",
    city: "",
    state: "",
    pinCode: "",
  });
  // Payment step: WHEN to pay is the buyer's choice — Pay on Delivery
  // (cash at the door) or Pay First (pay now with an enabled method +
  // proof, then the order is delivered). The old select also offered
  // "coming soon" methods that silently placed orders — removed.
  const [payWhen, setPayWhen] = useState<"delivery" | "first">("delivery");
  const [payMethod, setPayMethod] = useState("UPI");
  const [payRef, setPayRef] = useState("");
  const [payShot, setPayShot] = useState<ChatAttachmentData | null>(null);
  const [payShotErr, setPayShotErr] = useState<string | null>(null);
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const st = settingsQ.data;
  const prepaidMethods: string[] = [];
  if (st?.paymentUpiEnabled) prepaidMethods.push("UPI");
  if (st?.paymentBankEnabled) prepaidMethods.push("Bank Account");
  if (st?.paymentUsdtEnabled) prepaidMethods.push("USDT (Crypto)");
  const effPayMethod = prepaidMethods.includes(payMethod) ? payMethod : (prepaidMethods[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const [coTouched, setCoTouched] = useState(false);
  const [placed, setPlaced] = useState<{ id: number; total: number; payment: string } | null>(null);

  async function pickPayShot(f: File | null) {
    setPayShotErr(null);
    if (!f) {
      setPayShot(null);
      return;
    }
    const r = await readDepositScreenshot(f);
    if (!r.ok) {
      setPayShotErr(r.error);
      setPayShot(null);
      return;
    }
    setPayShot(r.att);
  }

  type CoErr = { key: string; label: string; msg: string };
  function checkoutErrors(): CoErr[] {
    const errs: CoErr[] = [];
    if (form.customerName.trim().length === 0)
      errs.push({ key: "customerName", label: t("co.fullName"), msg: t("val.name") });
    if (!phoneValidForCountry(form.phone, country))
      errs.push({ key: "phone", label: t("co.mobile"), msg: form.phone.trim() ? t("val.phoneCountry") : t("val.phoneMissing") });
    if (form.address.trim().length === 0)
      errs.push({ key: "address", label: t("co.address"), msg: t("val.address") });
    if (form.city.trim().length === 0)
      errs.push({ key: "city", label: t("co.city"), msg: t("val.city") });
    if (form.state.trim().length === 0)
      errs.push({ key: "state", label: regionLabel, msg: t("val.region") });
    if (payWhen === "first" && prepaidMethods.length === 0)
      errs.push({ key: "payProof", label: t("co.payment"), msg: t("val.payNoMethod") });
    if (payWhen === "first" && prepaidMethods.length > 0 && !payRef.trim() && !payShot)
      errs.push({ key: "payProof", label: t("co.payment"), msg: t("val.payProof") });
    return errs;
  }
  const coErrFor = (key: string) =>
    coTouched ? checkoutErrors().find((e) => e.key === key)?.msg : undefined;

  const paymentLabel = payWhen === "first" ? `Prepaid — ${effPayMethod}` : "Cash on Delivery";
  const place = useMutation({
    mutationFn: () =>
      api.placeOrder({
        buyerId: user!.id,
        customerName: form.customerName,
        phone: form.phone,
        address: form.address,
        city: form.city,
        state: form.state,
        pinCode: form.pinCode,
        paymentMethod: paymentLabel,
        paymentReference: payWhen === "first" ? payRef.trim() || undefined : undefined,
        paymentScreenshot: payWhen === "first" ? payShot ?? undefined : undefined,
      }),
    onSuccess: (r) => {
      if (!r.ok) {
        setError(r.error ?? t("co.failed"));
        return;
      }
      setPlaced({ id: r.orderId!, total: r.total, payment: paymentLabel });
      queryClient.invalidateQueries({ queryKey: ["cart"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-orders"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => setError(String(e)),
  });

  if (!user || user.role !== "buyer") {
    return <EmptyState title={t("cart.buyerOnlyT")} text={t("co.buyerOnlyD")} />;
  }
  if (placed) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
        <p className="font-display text-4xl">✓</p>
        <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text)]">
          {t("co.successT")}
        </h2>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {t("co.orderWord")} #{placed.id} · {t("cart.total")} {fmt(placed.total)} ·{" "}
          {t("co.successD")} {placed.payment}.
        </p>
        {placed.payment.startsWith("Prepaid — ") && (
          <p className="mx-auto mt-2 max-w-md rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-sm font-semibold text-[var(--text)]">⏳ {t("co.successPrepaid")}</p>
        )}
        <button type="button" onClick={onDone} className={primaryBtn + " mt-4"}>
          {t("co.viewOrders")}
        </button>
      </div>
    );
  }
  return (
    <div>
      <h2 className="font-display text-2xl font-bold text-[var(--text)]">{t("co.title")}</h2>
      <form
        className="mt-4 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          setCoTouched(true);
          if (checkoutErrors().length > 0) return;
          place.mutate();
        }}
      >
        {coTouched && checkoutErrors().length > 0 && (
          <ValidationSummary
            sectionLabel={t("co.title")}
            items={checkoutErrors().map((e) => ({ label: e.label, msg: e.msg }))}
          />
        )}
        <Field label={t("co.fullName")}>
          <input
            value={form.customerName}
            onChange={(e) => setForm({ ...form, customerName: e.target.value })}
            className={errInputCls(!!coErrFor("customerName"))}
            aria-label="Full name"
          />
          <FieldError msg={coErrFor("customerName")} />
        </Field>
        <Field label={t("co.mobile")}>
          <span className="flex gap-1.5"><span aria-hidden className="flex shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm font-bold text-[var(--text)]">{clientPhoneSpec(country) ? `+${clientPhoneSpec(country)!.dial}` : "+—"}</span><input
            inputMode="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder={phonePlaceholder(country)}
            className={`${errInputCls(!!coErrFor("phone"))} min-w-0 flex-1`}
            aria-label="Mobile number"
          /></span>
          <FieldError msg={coErrFor("phone")} />
        </Field>
        <Field label={t("co.address")}>
          <textarea
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            rows={2}
            className={errInputCls(!!coErrFor("address"))}
            aria-label="Delivery address"
          />
          <FieldError msg={coErrFor("address")} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("co.city")}>
            <input
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className={errInputCls(!!coErrFor("city"))}
              aria-label="City"
            />
            <FieldError msg={coErrFor("city")} />
          </Field>
          <Field label={regionLabel}>
            {regions ? (
              <select
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                className={errInputCls(!!coErrFor("state"))}
                aria-label={regionLabel}
              >
                <option value="">—</option>
                {regions.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            ) : (
              <input
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                className={errInputCls(!!coErrFor("state"))}
                aria-label={regionLabel}
              />
            )}
            <FieldError msg={coErrFor("state")} />
          </Field>
          <Field label={postalLabel}>
            <input
              inputMode="numeric"
              maxLength={postalLen ?? 10}
              value={form.pinCode}
              onChange={(e) => setForm({ ...form, pinCode: e.target.value })}
              placeholder={country === "Pakistan" ? "54000" : country === "India" ? "400001" : ""}
              className={errInputCls(!!coErrFor("pinCode"))}
              aria-label={postalLabel}
            />
            <FieldError msg={coErrFor("pinCode")} />
          </Field>
        </div>
        <div>
          <p className="font-display text-sm font-bold text-[var(--text)]">{t("co.payment")}</p>
          <div role="radiogroup" aria-label={t("co.payment")} className="mt-1.5 flex flex-col gap-2">
            <button
              type="button"
              role="radio"
              aria-checked={payWhen === "delivery"}
              onClick={() => setPayWhen("delivery")}
              className={`rounded-xl border p-3 text-left ${payWhen === "delivery" ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}
            >
              <span className="block font-display text-sm font-bold text-[var(--text)]">💵 {t("co.cod")}</span>
              <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">{t("co.payOnDeliveryD")}</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={payWhen === "first"}
              onClick={() => setPayWhen("first")}
              className={`rounded-xl border p-3 text-left ${payWhen === "first" ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}
            >
              <span className="block font-display text-sm font-bold text-[var(--text)]">⚡ {t("co.payFirst")}</span>
              <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">{t("co.payFirstD")}</span>
            </button>
          </div>
          {payWhen === "first" && (
            <div className="mt-2 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
              {prepaidMethods.length === 0 ? (
                <p className="text-sm leading-snug text-[var(--dim)]">{t("co.payLocalNote")}</p>
              ) : (
                <>
                  <Field label={t("co.payMethod")}>
                    <select
                      value={effPayMethod}
                      onChange={(e) => setPayMethod(e.target.value)}
                      className={inputCls}
                      aria-label={t("co.payMethod")}
                    >
                      {prepaidMethods.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </Field>
                  {effPayMethod === "USDT (Crypto)" ? (
                    st?.usdtDepositAddress ? (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                        <p className="text-sm font-semibold text-[var(--text)]">{t("co.payToAddress")}</p>
                        <p className="mt-1 inline-block rounded-full bg-[var(--accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent-ink)]">USDT — {st.depositNetwork}</p>
                        <p className="mt-2 break-all font-mono text-sm font-semibold text-[var(--text)]">{st.usdtDepositAddress}</p>
                        <div className="mt-2 inline-block rounded-lg bg-white p-1.5">
                          <QRCodeSVG value={st.usdtDepositAddress} size={132} bgColor="#FFFFFF" fgColor="#111827" level="M" marginSize={1} aria-label="USDT payment address QR code" />
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm leading-snug text-[var(--dim)]">{t("co.payUsdtSetup")}</p>
                    )
                  ) : (
                    <p className="text-sm leading-snug text-[var(--dim)]">{t("co.payLocalNote")}</p>
                  )}
                  <Field label={`${t("co.payRefLabel")}${payShot ? ` ${t("co.payRefOptional")}` : ""}`}>
                    <input
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      className={errInputCls(!!coErrFor("payProof"))}
                      aria-label="Payment transaction reference ID"
                    />
                  </Field>
                  <Field label={t("co.payShotLabel")}>
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      onChange={(e) => pickPayShot(e.target.files?.[0] ?? null)}
                      className={inputCls}
                      aria-label="Payment screenshot"
                    />
                    {payShot && (
                      <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                        📷 {payShot.fileName}
                        <button type="button" onClick={() => pickPayShot(null)} aria-label="Remove payment screenshot" className="text-rose-600">✕</button>
                      </p>
                    )}
                    {payShotErr && <p role="alert" className="mt-1 text-sm font-semibold text-rose-600">⚠ {payShotErr}</p>}
                  </Field>
                  <p className="text-xs leading-snug text-[var(--dim)]">{t("co.payProofHint")}</p>
                  <FieldError msg={coErrFor("payProof")} />
                </>
              )}
            </div>
          )}
        </div>
        {error && <p className="text-sm font-medium text-rose-600">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onCart} className={ghostBtn}>
            {t("co.back")}
          </button>
          <button type="submit" disabled={place.isPending} className={goldBtn + " flex-1"}>
            {place.isPending ? t("co.placing") : t("co.place")}
          </button>
        </div>
      </form>
    </div>
  );
}

function ProductReviews({ productId }: { productId: number }) {
  const { t } = useUi();
  const q = useQuery({
    queryKey: ["product-reviews", productId],
    queryFn: () => api.listProductReviews({ productId }),
  });
  const reviews = q.data?.reviews ?? [];
  const count = q.data?.count ?? 0;
  const avg = q.data?.avgRating ?? 0;
  return (
    <section className="mt-6">
      <h2 className="font-display text-lg font-extrabold text-[var(--text)]">{t("reviews.title")}</h2>
      {q.isPending ? (
        <p className="mt-2 text-sm text-[var(--dim)]">{t("orders.loading")}</p>
      ) : count === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">{t("reviews.none")}</p>
      ) : (
        <>
          <p className="mt-2 text-sm font-semibold text-[var(--text)]">
            {"★".repeat(Math.round(avg))}
            {"☆".repeat(5 - Math.round(avg))} {avg.toFixed(1)} · {count} {count === 1 ? t("reviews.one") : t("reviews.many")}
          </p>
          <ul className="mt-3 flex flex-col gap-3">
            {reviews.map((r: any) => (
              <li key={r.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                <p className="text-sm font-bold text-[var(--text)]">
                  {"★".repeat(r.rating)}
                  {"☆".repeat(5 - r.rating)}
                  <span className="ml-1 font-semibold text-[var(--dim)]">
                    {r.buyerName} · {t("reviews.verified")}
                  </span>
                </p>
                {r.comment && <p className="mt-1 text-sm text-[var(--text)]">{r.comment}</p>}
                <p className="mt-1 text-xs text-[var(--dim)]">{new Date(r.createdAt).toLocaleDateString()}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// Homepage "What Our Customers Say" carousel (2026-10-31): auto-scrolls
// like the Featured marquee (same track classes: continuous loop, pause
// on hover/focus, manual scroll under reduced motion). Two honest kinds
// of cards, never mixed up:
//  - Buyer reviews (listRecentReviews): visible reviews buyers wrote on
//    Delivered orders — stars, first name only, product name, and the
//    existing "Verified purchase" badge. Nothing here is invented.
//  - Store-added entries (listStoreEntries): messages the ADMIN wrote.
//    They carry NO stars, NO name and NO verified mark — only an
//    "Added by the store" badge on a gold-bordered card, so no visitor
//    can mistake one for a customer review. No city is shown for either
//    kind (reviews store none).
// The Admin's section switch (settings) hides the whole section when
// OFF. With zero content of either kind and the section ON, an honest
// empty state shows instead of placeholder reviews.
function CustomerReviewsCarousel() {
  const { t } = useUi();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const q = useQuery({
    queryKey: ["recent-reviews"],
    queryFn: () => api.listRecentReviews({ limit: 20 }),
  });
  const sq = useQuery({
    queryKey: ["store-entries"],
    queryFn: () => api.listStoreEntries({}),
  });
  if (settingsQ.data && settingsQ.data.reviewsSectionEnabled === false) return null;
  const reviews = q.data?.reviews ?? [];
  const entries = sq.data?.entries ?? [];
  const buyerCard = (r: any, key: string) => (
    <article key={key} className="w-[280px] shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm sm:w-[320px]">
      <p aria-label={`${r.rating} out of 5 stars`}>
        <span className="text-[var(--gold)]">{"★".repeat(r.rating)}</span>
        <span className="text-[var(--dim)]">{"☆".repeat(5 - r.rating)}</span>
      </p>
      {r.comment && <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">{r.comment}</p>}
      <p className="mt-3 text-xs font-semibold text-[var(--dim)]">{r.productName}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--text)]">
        {r.buyerName}
        <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-ink)]">{t("reviews.verified")}</span>
      </p>
    </article>
  );
  const storeCard = (e: any, key: string) => (
    <article key={key} className="w-[280px] shrink-0 rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface-alt)] p-4 shadow-sm sm:w-[320px]">
      <p className="text-sm leading-relaxed text-[var(--text)]">{e.text}</p>
      <p className="mt-3">
        <span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-bold text-[var(--gold-ink)]">{t("rev.storeAdded")}</span>
      </p>
    </article>
  );
  const row = (prefix: string) => (
    <>
      {reviews.map((r: any) => buyerCard(r, `${prefix}-${r.id}`))}
      {entries.map((e: any) => storeCard(e, `${prefix}-store-${e.id}`))}
    </>
  );
  // Few cards: a looping marquee needs two identical halves, and with
  // only a handful of reviews the seam sits inside the visible row —
  // the first review shows twice at once, which reads as a duplicated
  // review. So the marquee runs only once one half (5+ cards, ~1600px)
  // fills the viewport; below that the cards sit in a plain static row
  // (scrollable sideways on small screens), each shown exactly once
  // (2026-11-07).
  const marquee = reviews.length + entries.length >= 5;
  return (
    <section aria-label={t("rev.title")} className="mt-12">
      <h2 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)]">
        {t("rev.title")}
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">{t("rev.sub")}</p>
      {q.isPending || sq.isPending || settingsQ.isPending ? (
        <p className="mt-3 text-sm text-[var(--dim)]">{t("shop.loading")}</p>
      ) : reviews.length === 0 && entries.length === 0 ? (
        <p className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-sm text-[var(--dim)]">{t("rev.empty")}</p>
      ) : marquee ? (
        <div className="feat-marquee mt-5 overflow-hidden">
          <div className="feat-marquee-track flex w-max">
            <div className="flex gap-3 pr-3">
              {row("rev")}
            </div>
            <div className="flex gap-3 pr-3" aria-hidden="true" inert>
              {row("rev-dup")}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-5 flex gap-3 overflow-x-auto pb-1">
          {row("rev")}
        </div>
      )}
    </section>
  );
}

function OrderItemReviews({ order, buyerId }: { order: Order; buyerId: number }) {
  const { t } = useUi();
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<number | null>(null);
  const mine = useQuery({
    queryKey: ["my-reviews", buyerId],
    queryFn: () => api.listMyReviews({ buyerId }),
  });
  const reviewed = new Set((mine.data?.reviewed ?? []).map((r: any) => `${r.orderId}:${r.productId}`));
  const submit = useMutation({
    mutationFn: (args: { productId: number; rating: number; comment: string }) =>
      api.submitReview({ buyerId, orderId: order.id, productId: args.productId, rating: args.rating, comment: args.comment }),
    onSuccess: (res: any, args: { productId: number }) => {
      if (!res?.ok) {
        setErr(res?.error ?? "Could not submit review.");
        return;
      }
      setDoneId(args.productId);
      setOpenId(null);
      setStars(0);
      setComment("");
      setErr(null);
      queryClient.invalidateQueries({ queryKey: ["my-reviews", buyerId] });
      queryClient.invalidateQueries({ queryKey: ["product-reviews", args.productId] });
    },
    onError: (e: any) => setErr(String(e?.message ?? e)),
  });
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-[var(--border)] pt-2">
      {order.items.map((it: any) => {
        const key = `${order.id}:${it.productId}`;
        if (reviewed.has(key) || doneId === it.productId) {
          return (
            <p key={key} className="text-xs font-semibold text-emerald-600">
              {t("reviews.submitted")} — {it.productName}
            </p>
          );
        }
        return (
          <div key={key}>
            <button
              type="button"
              onClick={() => {
                setOpenId(openId === it.productId ? null : it.productId);
                setErr(null);
              }}
              className={ghostBtn + " px-3 py-1.5 text-xs"}
            >
              {t("reviews.write")} — {it.productName}
            </button>
            {openId === it.productId && (
              <div className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
                <p className="text-xs font-bold text-[var(--text)]">{t("reviews.yourRating")}</p>
                <div className="mt-1 flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-label={`${n} star`}
                      onClick={() => setStars(n)}
                      className={`text-2xl ${stars >= n ? "text-amber-500" : "text-[var(--dim)]"}`}
                    >
                      {stars >= n ? "★" : "☆"}
                    </button>
                  ))}
                </div>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder={t("reviews.yourComment")}
                  className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
                />
                {err && (
                  <p role="alert" className="mt-1 text-xs font-semibold text-rose-600">
                    {err}
                  </p>
                )}
                <button
                  type="button"
                  disabled={submit.isPending}
                  onClick={() => {
                    if (!stars) {
                      setErr(t("reviews.pickRating"));
                      return;
                    }
                    submit.mutate({ productId: it.productId, rating: stars, comment });
                  }}
                  className={goldBtn + " mt-2 px-4 py-2 text-sm"}
                >
                  {t("reviews.submit")}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function OrderCard({ order, hideItems, proofViewerId, reviewBuyerId, codActor, buyerView, cancelBuyerId }: { order: Order; hideItems?: boolean; proofViewerId?: number; reviewBuyerId?: number; codActor?: { role: "seller" | "admin"; id: number }; buyerView?: boolean; cancelBuyerId?: number }) {
  const { fmt, t } = useUi();
  const queryClient = useQueryClient();
  const [cancelArmed, setCancelArmed] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [cancelDone, setCancelDone] = useState(false);
  const byCustomer = order.placedBy === "admin";
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display font-bold text-[var(--text)]">Order #{order.id}</h3>
        <StatusBadge status={order.status} />
        {byCustomer && (
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-strong)]">{buyerView ? null : "🧾 "}{t("order.byCustomer")}</span>
        )}
        <span className="ml-auto text-xs text-[var(--dim)]">
          {new Date(order.createdAt).toLocaleString()}
        </span>
      </div>
      {order.status !== "Cancelled" && (
        <div className="mt-3">
          <div className="relative mx-3">
            <div className="absolute left-3 right-3 top-3 h-0.5 bg-[var(--border)]" />
            <div
              className="absolute left-3 top-3 h-0.5 bg-emerald-600"
              style={{
                width:
                  order.status === "Delivered"
                    ? "calc(100% - 24px)"
                    : order.status === "Shipped"
                      ? "calc(50% - 12px)"
                      : "0%",
              }}
            />
            <div className="relative flex justify-between">
              {[
                { key: "placed", label: t("track.placed"), done: true },
                {
                  key: "shipped",
                  label: t("track.shipped"),
                  done: order.status === "Shipped" || order.status === "Delivered",
                },
                { key: "delivered", label: t("track.delivered"), done: order.status === "Delivered" },
              ].map((s, idx) => (
                <div key={s.key} className="flex flex-col items-center gap-1">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                      s.done ? "bg-emerald-600 text-white" : "bg-[var(--surface-alt)] text-[var(--dim)]"
                    }`}
                  >
                    {s.done ? "✓" : idx + 1}
                  </span>
                  <span
                    className={`text-[11px] font-semibold ${s.done ? "text-[var(--text)]" : "text-[var(--dim)]"}`}
                  >
                    {s.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* The products strip (the row of ordered products) is shown for
          buyers and Admin, but NOT in the seller's order area: there it
          only cluttered the order details. Product viewing and removal
          live only in the seller's Products tab. */}
      {!hideItems && (
        <ul className="mt-2 flex flex-col gap-1 text-sm text-[var(--text)]">
          {order.items.map((it) => (
            <li key={it.productId} className="flex justify-between gap-2">
              <span>
                {it.productName} × {it.qty}
              </span>
              <span className="font-medium">{fmt(it.buyerPrice * it.qty)}</span>
            </li>
          ))}
        </ul>
      )}
      {reviewBuyerId === order.buyerId && order.status === "Delivered" && (
        <OrderItemReviews order={order} buyerId={reviewBuyerId} />
      )}
      {/* Buyer view: one clean summary line (payment + total). The
          name / city / PIN used to repeat here AND in the Deliver-to
          line below; buyers now get a single delivery block instead,
          with their name folded into it. Sellers and Admin keep the
          full summary line, which they need at a glance. */}
      <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-[var(--border)] pt-2 text-sm">
        <span className="text-[var(--dim)]">
          {buyerView ? (
            <>{order.paymentMethod}</>
          ) : byCustomer ? (
            <>{order.paymentMethod}</>
          ) : (
            <>
              {order.customerName} · {order.city}
              {order.state ? `, ${order.state}` : ""}
              {order.pinCode ? ` — ${order.pinCode}` : ""}
            </>
          )}
        </span>
        <strong className="font-display text-[var(--text)]">{fmt(order.total)}</strong>
      </div>
      {/* Full delivery details — the street address and phone the
          buyer gave at checkout. This card is the ONLY order surface
          every viewer shares (the buyer, the fulfilling seller and
          Customer Service in the Admin Panel), and without it nobody
          could deliver the order or contact the buyer: earlier the
          card showed only name / city / PIN. Shown only to the order's
          own buyer, its attributed sellers and the Admin — the reads
          behind this card never return another customer's order. */}
      {(order.address || order.phone) && (
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
          {buyerView ? null : "📍 "}{t("order.deliverTo")}:{" "}
          <span className="text-[var(--text)]">
            {buyerView && order.customerName ? `${order.customerName}, ` : ""}
            {order.address}
            {order.city ? `, ${order.city}` : ""}
            {order.state ? `, ${order.state}` : ""}
            {order.pinCode ? ` — ${order.pinCode}` : ""}
          </span>
          {order.phone && (
            <>
              {" "}· {buyerView ? null : "📞 "}<span className="text-[var(--text)]">{order.phone}</span>
            </>
          )}
        </p>
      )}
      {(order.paymentReference || order.hasPaymentProof) && (
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          {order.paymentReference && (
            <>{buyerView ? null : "🧾 "}{t("order.payRef")}: <strong className="break-all text-[var(--text)]">{order.paymentReference}</strong></>
          )}
          {order.paymentReference && order.hasPaymentProof ? " · " : ""}
          {order.hasPaymentProof && <>{buyerView ? null : "📷 "}{t("order.proofAttached")}</>}
        </p>
      )}
      {/* Prepaid payment verification gate — clear stage text for the
          buyer (and the Admin). Sellers never receive these orders in
          their lists, so nothing here appears on the seller side. */}
      {order.paymentStatus === "pending" && (
        <p className="mt-2 rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-xs font-semibold text-[var(--text)]">⏳ {t("paygate.under")}</p>
      )}
      {order.paymentStatus === "verified" && order.status !== "Delivered" && (
        <p className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-xs font-semibold text-[var(--success-text)]">✓ {t("paygate.verified")}</p>
      )}
      {order.paymentStatus === "rejected" && (
        <p role="alert" className="mt-2 rounded-lg bg-[var(--alert-bg)] px-3 py-2 text-xs font-semibold text-[var(--text)]">
          ✕ {t("paygate.rejected")}
          {order.paymentRejectReason && <> {t("paygate.reason")}: {order.paymentRejectReason}</>}
        </p>
      )}
      {buyerView && cancelBuyerId !== undefined && order.status === "Pending" && order.paymentStatus !== "verified" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {cancelDone ? (
            <p role="status" className="text-xs font-semibold text-emerald-700">✓ {t("order.cancelDone")}</p>
          ) : cancelArmed ? (
            <>
              <button
                type="button"
                disabled={cancelBusy}
                onClick={async () => {
                  setCancelBusy(true);
                  setCancelErr(null);
                  try {
                    const res: any = await api.cancelBuyerOrder({ orderId: order.id, buyerId: cancelBuyerId });
                    if (!res?.ok) {
                      setCancelErr(res?.error ?? "Could not cancel order.");
                      setCancelBusy(false);
                      return;
                    }
                    setCancelDone(true);
                    setCancelArmed(false);
                    queryClient.invalidateQueries({ queryKey: ["buyer-orders"] });
                    queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
                    queryClient.invalidateQueries({ queryKey: ["admin-seller-orders"] });
                    queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
                  } catch (e: any) {
                    setCancelErr(String(e?.message ?? e));
                  }
                  setCancelBusy(false);
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              >
                {t("order.cancelConfirm")}
              </button>
              <button type="button" onClick={() => setCancelArmed(false)} className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("order.cancelKeep")}</button>
            </>
          ) : (
            <button type="button" onClick={() => setCancelArmed(true)} className="px-2 py-1.5 text-xs font-semibold text-rose-600">{t("order.cancelBtn")}</button>
          )}
          {cancelErr && (
            <p role="alert" className="text-xs font-semibold text-rose-600">{cancelErr}</p>
          )}
        </div>
      )}
      {proofViewerId !== undefined && order.hasPaymentProof && (
        <div className="mt-2"><OrderPaymentProofView orderId={order.id} adminId={proofViewerId} /></div>
      )}
    </div>
  );
}

function OrdersView({ user }: { user: User }) {
  const { t } = useUi();
  const orders = useQuery({
    queryKey: ["buyer-orders", user?.id],
    queryFn: () => api.listBuyerOrders({ buyerId: user!.id }),
    enabled: !!user && user.role === "buyer",
  });
  if (!user) {
    return <EmptyState title={t("cart.signInT")} text={t("orders.signInD")} />;
  }
  if (user.role !== "buyer") {
    return <EmptyState title={t("orders.title")} text={t("orders.buyerOnlyD")} />;
  }
  if (orders.isPending)
    return <p className="py-10 text-center text-[var(--dim)]">{t("orders.loading")}</p>;
  const list = orders.data?.orders ?? [];
  if (list.length === 0) {
    return <EmptyState title={t("orders.emptyT")} text={t("orders.emptyD")} />;
  }
  return (
    <div>
      <h2 className="font-display text-2xl font-bold text-[var(--text)]">{t("orders.title")}</h2>
      <div className="mt-4 flex flex-col gap-3">
        {list.map((o) => (
          <OrderCard key={o.id} order={o} proofViewerId={user.id} reviewBuyerId={user.id} buyerView cancelBuyerId={user.id} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------- Seller application form ------------------------ */


type UploadInfo = { blobKey: string; fileName: string; contentType: string; size: number; previewUrl: string };

async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const max = 1200;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale >= 1 && file.size < 900000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const cx = canvas.getContext("2d"); if (!cx) return file;
    cx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.82));
    return blob ?? file;
  } catch { return file; }
}

function FileNameField({ label, value, onChange, required, kind, onUpload }: {
  label: string; value: string; onChange: (name: string) => void; required?: boolean;
  kind?: "photo" | "logo" | "docFront" | "docBack"; onUpload?: (info: UploadInfo | null) => void;
}) {
  const { t } = useUi();
  const [busy, setBusy] = useState(false);
  const [uerr, setUerr] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <Field label={label}>
      <input type="file" required={required} aria-label={label} accept="image/*,application/pdf"
        onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          onChange(file.name); setUerr(null); setDone(false);
          if (file.size > 3 * 1024 * 1024 && !file.type.startsWith("image/")) { setUerr(t("sa.tooLarge")); onChange(""); onUpload?.(null); return; }
          if (!kind || !onUpload) return;
          setBusy(true);
          try {
            const prepared = await compressImage(file);
            const asFile = prepared instanceof File ? prepared : new File([prepared], file.name.replace(/\.(png|webp)$/i, ".jpg"), { type: prepared.type || file.type });
            const enc = await fileToBase64(asFile);
            if (enc.dataBase64.length > 5800000) { setUerr(t("sa.tooLarge")); onChange(""); onUpload?.(null); setBusy(false); return; }
            const r = await api.uploadSellerDocument({ fileName: file.name, contentType: enc.mimeType, dataBase64: enc.dataBase64, kind });
            if (!r.ok || !r.blobKey) { setUerr(r.error ?? t("sa.tooLarge")); onChange(""); onUpload?.(null); setBusy(false); return; }
            const pv = enc.mimeType.startsWith("image/") ? URL.createObjectURL(asFile) : "";
            setPreview(pv || null); setDone(true);
            onUpload({ blobKey: r.blobKey, fileName: r.fileName, contentType: r.contentType, size: r.size, previewUrl: pv });
          } catch (err) { setUerr("Upload failed — please choose the file again."); onChange(""); onUpload?.(null); }
          setBusy(false);
        }}
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
      {busy && <span className="mt-1 block text-xs font-semibold text-[var(--dim)]">{t("sa.uploading")}</span>}
      {uerr && <span role="alert" className="mt-1 block text-xs font-semibold text-rose-600">⚠ {uerr}</span>}
      {value && !uerr && <span className="mt-1 block text-xs text-[var(--dim)]">📎 {value}{done ? ` — ${t("sa.uploaded")}` : ""}</span>}
      {preview && <img src={preview} alt={label} className="mt-2 h-20 w-20 rounded-lg object-cover border border-[var(--border)]" />}
    </Field>
  );
}

function formatBytes(n: number | null | undefined): string { if (!n) return ""; if (n < 1024) return `${n} B`; if (n < 1048576) return `${Math.round(n / 1024)} KB`; return `${(n / 1048576).toFixed(1)} MB`; }
function kindLabel(kind: string): string { if (kind === "admin_credit") return "Customer Service Credit"; if (kind === "order_completed") return "Order Completed"; if (kind === "order_payment_held") return "Order Payment Held"; if (kind === "order_payment_released") return "Order Payment Released"; if (kind === "balance_correction") return "Balance Correction — completed orders"; if (kind === "deposit") return "Deposit"; if (kind === "withdraw") return "Withdrawal"; if (kind === "withdraw_paid") return "Withdrawal Paid"; if (kind === "admin_withdraw") return "Customer Service Withdrawal"; if (kind === "order_payment") return "Order Payment"; if (kind === "plan_bonus") return "Plan Bonus"; if (kind === "plan_purchase") return "Plan Purchase"; return kind; }

type WithdrawalEntry = { id: number; kind: string; amount: number; method: string; paymentReference: string; note: string; status: string; createdAt: string };
type DepositEntry = { id: number; kind: string; amount: number; method: string; reference: string; note: string; createdAt: string };

function FinanceSummary({ finance, compact, hideBalance }: { finance: { availableBalance: number; totalBalance?: number; pendingOrderHolds?: number; usedAmount: number; pendingWithdrawal: number; pendingDeposit: number; pendingOrderEarnings: number; totalPending: number; totalOrderValue: number; orderCount: number; totalDeposited?: number; totalWithdrawn?: number; withdrawals?: WithdrawalEntry[]; deposits?: DepositEntry[]; totalAdminCredit?: number; earningsCleared?: number; orders?: Array<{ orderId: number; pendingAmount: number; status: string }> }; compact?: boolean; hideBalance?: boolean }) {
  const { t, fmtExact } = useUi();
  // Pending = ONLY order cost held for orders in Shipment. Total =
  // Available + Pending. Deposit/withdrawal requests awaiting approval
  // are shown separately below and are never part of Pending.
  const pendingHeld = finance.pendingOrderHolds ?? finance.totalPending;
  const totalBalance = finance.totalBalance ?? finance.availableBalance + pendingHeld;
  const heldOrders = (finance.orders ?? []).filter((o) => o.pendingAmount > 0);
  return (<div>
    {/* 1 — Total Balance (big) + 2 — Available / 3 — Pending. Skipped when
        hideBalance is set: the Seller Wallet shows these same three
        figures in its compact balance strip at the very top instead, so
        the balance is never shown twice. */}
    {!hideBalance && (
    <div className="grid grid-cols-3 gap-2">
      <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5">
        <p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("w.balance")}</p>
        <p className="font-display text-base font-extrabold text-emerald-600">{fmtExact(finance.availableBalance)}</p>
      </div>
      <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5">
        <p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.pendingCard")}</p>
        <p className="font-display text-base font-extrabold text-amber-600">{fmtExact(pendingHeld)}</p>
      </div>
      <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5">
        <p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.total")}</p>
        <p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(totalBalance)}</p>
      </div>
    </div>
    )}
    {/* Per-order held list — exactly what makes up Pending */}
    {heldOrders.length > 0 && (
    <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <p className="text-sm font-bold text-[var(--text)]">{t("fin.heldOrders")}</p>
      {(
        <ul className="mt-1.5 flex flex-col gap-1">
          {heldOrders.map((o) => (
            <li key={o.orderId} className="flex flex-wrap items-center gap-2 text-sm">
              <strong className="text-[var(--text)]">Order #{o.orderId}</strong>
              <StatusBadge status={o.status} />
              <span className="ml-auto font-display font-bold text-[var(--text)]">{t("fin.heldAmount")}: {fmtExact(o.pendingAmount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
    )}
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
      <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.used")}</p><p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(finance.usedAmount)}</p></div>
      <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.ordersTotal")} ({finance.orderCount})</p><p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(finance.totalOrderValue)}</p></div>
      {finance.earningsCleared !== undefined && <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.profit")} ({t("sord.secCompleted")})</p><p className="font-display text-base font-extrabold text-emerald-600">{fmtExact(finance.earningsCleared)}</p></div>}
      {finance.totalAdminCredit !== undefined && <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("fin.adminCredit")}</p><p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(finance.totalAdminCredit)}</p></div>}
      {finance.totalWithdrawn !== undefined && <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("w.withdrawn")}</p><p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(finance.totalWithdrawn)}</p></div>}
      {finance.totalDeposited !== undefined && <div className="min-w-0 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5"><p className="truncate text-[11px] font-semibold text-[var(--dim)]">{t("w.deposited")}</p><p className="font-display text-base font-extrabold text-[var(--text)]">{fmtExact(finance.totalDeposited)}</p></div>}
    </div>
    {/* Requests awaiting approval — separate from Pending, no effect on it */}
    {(finance.pendingDeposit > 0 || finance.pendingWithdrawal > 0) && (
    <div className="mt-3 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
      <p className="font-semibold text-[var(--text)]">{t("fin.requestsAwaiting")}</p>
      <div className="mt-1 grid gap-1 sm:grid-cols-2">
        <p><span className="text-[var(--dim)]">{t("fin.pendingDeposit")}:</span> <strong>{fmtExact(finance.pendingDeposit)}</strong></p>
        <p><span className="text-[var(--dim)]">{t("fin.pendingWithdraw")}:</span> <strong>{fmtExact(finance.pendingWithdrawal)}</strong></p>
      </div>
    </div>
    )}
    {/* Total Withdrawn / Total Deposited — money that has ACTUALLY moved.
        Withdrawn counts only payouts (Paid ✓ requests + direct Admin
        Withdrawals); pending/rejected requests never count. Deposited
        counts Admin-approved deposits PLUS direct Customer Service
        Credits (Admin → Add Amount), each exactly once. Both come from
        the same shared finance computation as every figure above. */}
    {finance.totalWithdrawn !== undefined && (
      <div className="mt-3">

        {finance.withdrawals !== undefined && (
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <p className="text-sm font-bold text-[var(--text)]">⬆️ {t("fin.withdrawalsList")} ({finance.withdrawals.length})</p>
            {finance.withdrawals.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--dim)]">{t("fin.noWithdrawals")}</p>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {finance.withdrawals.map((wd) => (
                  <li key={wd.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="rounded-full bg-[var(--success-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--success-text)]">{t("fin.paidBadge")}</span>
                    <span className="min-w-0 text-[var(--text)]">{wd.kind === "admin_withdraw" ? t("fin.adminWithdrawal") : wd.method || t("w.withdraw")}{wd.paymentReference ? ` · ${wd.paymentReference}` : ""}{wd.note && wd.kind === "admin_withdraw" ? ` · ${wd.note}` : ""}</span>
                    <span className="ml-auto font-display font-bold text-[var(--text)]">−{fmtExact(wd.amount)}</span>
                    <span className="w-full text-[11px] text-[var(--dim)]">{new Date(wd.createdAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {finance.deposits !== undefined && (
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <p className="text-sm font-bold text-[var(--text)]">⬇️ {t("fin.depositsList")} ({finance.deposits.length})</p>
            {finance.deposits.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--dim)]">{t("fin.noDeposits")}</p>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {finance.deposits.map((dp) => (
                  <li key={dp.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 text-[var(--text)]">{dp.kind === "admin_credit" ? t("fin.adminCredit") : dp.method}{dp.kind !== "admin_credit" && dp.reference ? ` · ${dp.reference}` : ""}{dp.kind === "admin_credit" && dp.note ? ` · ${dp.note}` : ""}</span>
                    <span className="ml-auto font-display font-bold text-[var(--text)]">+{fmtExact(dp.amount)}</span>
                    <span className="w-full text-[11px] text-[var(--dim)]">{new Date(dp.createdAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    )}
  </div>);
}

function FinanceOrdersLedger({ finance }: { finance: { orders: Array<{ orderId: number; createdAt: string; productNames: string; orderAmount: number; profit: number; clearedAmount: number; pendingAmount: number; status: string; payableCost?: number; paidFromWallet?: boolean }>; ledger: Array<{ id: string; kind: string; amount: number; direction: string; method: string; reference: string; note: string; status: string; runningBalance: number; createdAt: string }> } }) {
  const { t, fmt, fmtExact } = useUi();
  return (<div className="mt-4 grid gap-5 lg:grid-cols-2">
    <div><h4 className="font-display font-bold text-[var(--text)]">{t("fin.orderBreakdown")} ({finance.orders.length})</h4>
      {finance.orders.length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noOrders")}</p> : <div className="mt-2 flex flex-col gap-2">{finance.orders.map((o) => (<div key={o.orderId} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"><div className="flex flex-wrap gap-2"><strong>Order #{o.orderId}</strong><StatusBadge status={o.status} />{o.paidFromWallet && <span className="rounded-full bg-[var(--success-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--success-text)]">{t("sord.paidFromWallet")}</span>}<span className="ml-auto font-display font-bold">{fmtExact(o.orderAmount)}</span></div><p className="mt-1 text-xs text-[var(--dim)]">{o.productNames} · {new Date(o.createdAt).toLocaleString()}</p><p className="mt-1 text-xs">{t("fin.profit")}: <strong>{fmtExact(o.profit)}</strong> · {t("fin.clearedFull")}: <strong>{fmtExact(o.clearedAmount)}</strong> · {t("fin.heldAmount")}: <strong>{fmtExact(o.pendingAmount)}</strong>{o.payableCost !== undefined && <> · {t("sord.payable")}: <strong>{fmtExact(o.payableCost)}</strong></>}</p></div>))}</div>}
    </div>
    <div><h4 className="font-display font-bold text-[var(--text)]">{t("fin.ledger")} ({finance.ledger.length})</h4>
      {finance.ledger.length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("w.noHistory")}</p> : <div className="mt-2 flex flex-col gap-2">{finance.ledger.map((e) => (<div key={e.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"><div className="flex flex-wrap gap-2"><strong>{kindLabel(e.kind)}</strong><StatusBadge status={e.status} /><span className="ml-auto font-display font-bold">{e.direction === "debit" ? "−" : "+"}{fmtExact(e.amount)}</span></div><p className="mt-1 text-xs text-[var(--dim)]">{e.method}{e.reference ? ` · ${e.reference}` : ""}{e.note ? ` · ${e.note}` : ""} · {new Date(e.createdAt).toLocaleString()}</p>{e.status === "rejected" && e.note && <p className="mt-1 rounded-lg bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">{e.note}</p>}<p className="text-xs">{t("fin.running")}: <strong>{fmtExact(e.runningBalance)}</strong></p></div>))}</div>}
    </div>
  </div>);
}

function SellerApplicationForm({ onDone, convertUser }: { onDone: (u?: NonNullable<User>) => void; convertUser?: NonNullable<User> }) {
  const { t } = useUi();
  // Buyer → seller shift: when the signed-in buyer opens this form,
  // their account details are already on file — only the remaining
  // store + verification details are asked, and submitting converts
  // the same account (no new account, no new password).
  const isConvert = !!convertUser;
  const [showSellerPw, setShowSellerPw] = useState(false);
  const accountCountry = (convertUser?.country ?? "").trim();
  const needsCountry = isConvert && !accountCountry;
  const [convertedUser, setConvertedUser] = useState<NonNullable<User> | null>(null);
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [f, setF] = useState({
    country: convertUser?.country ?? "",
    name: convertUser?.name ?? "",
    email: convertUser?.email ?? "",
    password: "",
    phone: convertUser?.phone ?? "",
    address: "",
    city: "",
    state: "",
    pinCode: "",
    dateOfBirth: "",
    photoFileName: "",
    storeName: "",
    storeDescription: "",
    storeLogoFileName: "",
    storeAddress: "",
    businessType: "Individual",
    gstNumber: "",
    docType: "National ID Card" as "Aadhaar Card" | "Ration Card" | "PAN Card" | "Voter ID" | "Passport" | "National ID Card",
    docNumber: "",
    docFrontFileName: "",
    docBackFileName: "",
  });
  const [touched, setTouched] = useState(false);
  const topRef = useRef<HTMLDivElement | null>(null);
  const [uploads, setUploads] = useState<Record<string, UploadInfo | null>>({});

  type FieldErr = { key: string; label: string; msg: string };
  function stepErrors(s: number): FieldErr[] {
    const errs: FieldErr[] = [];
    if (s === 1) {
      // Shift mode: account details (country/name/email/phone/
      // password) are already on file and are not re-asked — only a
      // missing country is asked. Address + DOB are always checked.
      if (!isConvert) {
        if (!f.country)
          errs.push({ key: "country", label: t("acc.country"), msg: t("val.country") });
        if (!f.name.trim())
          errs.push({ key: "name", label: t("sa.fullName"), msg: t("val.name") });
        const emailGiven = f.email.trim() !== "";
        const phoneGiven = f.phone.trim() !== "";
        if (!emailGiven && !phoneGiven)
          errs.push({ key: "contact", label: `${t("auth.withGmail")} / ${t("auth.withMobile")}`, msg: t("val.oneContact") });
        if (emailGiven && !isEmailOk(f.email))
          errs.push({ key: "email", label: t("sa.email"), msg: t("val.email") });
        if (phoneGiven && !(f.phone.replace(/\D/g, "").length >= 7 && f.phone.replace(/\D/g, "").length <= 15))
          errs.push({ key: "phone", label: t("sa.phone"), msg: t("val.phoneCountry") });
        if (f.password.length === 0)
          errs.push({ key: "password", label: t("sa.password"), msg: t("val.passwordMissing") });
        else if (f.password.length < 8)
          errs.push({ key: "password", label: t("sa.password"), msg: t("val.password") });
      } else if (needsCountry && !f.country) {
        errs.push({ key: "country", label: t("acc.country"), msg: t("val.country") });
      }
      if (!f.address.trim())
        errs.push({ key: "address", label: t("sa.address"), msg: t("val.address") });
      if (!f.city.trim())
        errs.push({ key: "city", label: t("sa.city"), msg: t("val.city") });
      if (!f.state.trim())
        errs.push({ key: "state", label: t("sa.state"), msg: t("val.region") });
      if (!f.dateOfBirth)
        errs.push({ key: "dateOfBirth", label: t("sa.dob"), msg: t("val.dob") });
      else if (f.dateOfBirth > new Date().toISOString().slice(0, 10))
        errs.push({ key: "dateOfBirth", label: t("sa.dob"), msg: "Date of birth cannot be in the future — please select the correct date." });
    }
    if (s === 2) {
      if (!f.storeName.trim())
        errs.push({ key: "storeName", label: t("sa.storeName"), msg: t("val.storeName") });
      if (!f.storeDescription.trim())
        errs.push({ key: "storeDescription", label: t("sa.storeDesc"), msg: t("val.storeDesc") });
      if (!f.storeAddress.trim())
        errs.push({ key: "storeAddress", label: t("sa.storeAddress"), msg: t("val.storeAddress") });
    }
    if (s === 3) {
      if (!f.docType)
        errs.push({ key: "docType", label: t("sa.docType"), msg: t("val.docType") });
      if (!f.docNumber.trim())
        errs.push({ key: "docNumber", label: t("sa.docNumber"), msg: t("val.docNumber") });
      if (!f.docFrontFileName)
        errs.push({ key: "docFrontFileName", label: t("sa.docFront"), msg: t("val.docFront") });
    }
    return errs;
  }
  const currentErrors = touched ? stepErrors(step) : [];
  const errFor = (key: string) =>
    touched ? stepErrors(step).find((e) => e.key === key)?.msg : undefined;

  const apply = useMutation({
    mutationFn: () =>
      isConvert
        ? api.convertBuyerToSeller({
            userId: convertUser!.id,
            country: needsCountry ? f.country : undefined,
            address: f.address,
            city: f.city,
            state: f.state,
            pinCode: f.pinCode,
            dateOfBirth: f.dateOfBirth,
            photoFileName: f.photoFileName || undefined,
            storeName: f.storeName,
            storeDescription: f.storeDescription,
            storeLogoFileName: f.storeLogoFileName || undefined,
            storeAddress: f.storeAddress,
            businessType: f.businessType,
            gstNumber: f.gstNumber || undefined,
            docType: f.docType,
            docNumber: f.docNumber,
            docFrontFileName: f.docFrontFileName,
            docBackFileName: f.docBackFileName || undefined,
            photoBlobKey: uploads.photo?.blobKey, photoContentType: uploads.photo?.contentType, photoSize: uploads.photo?.size,
            storeLogoBlobKey: uploads.logo?.blobKey, storeLogoContentType: uploads.logo?.contentType, storeLogoSize: uploads.logo?.size,
            docFrontBlobKey: uploads.docFront?.blobKey, docFrontContentType: uploads.docFront?.contentType, docFrontSize: uploads.docFront?.size,
            docBackBlobKey: uploads.docBack?.blobKey, docBackContentType: uploads.docBack?.contentType, docBackSize: uploads.docBack?.size,
          })
        : api.registerSeller({
        country: f.country,
        name: f.name,
        email: f.email.trim() || undefined,
        password: f.password,
        phone: f.phone,
        address: f.address,
        city: f.city,
        state: f.state,
        pinCode: f.pinCode,
        dateOfBirth: f.dateOfBirth,
        photoFileName: f.photoFileName || undefined,
        storeName: f.storeName,
        storeDescription: f.storeDescription,
        storeLogoFileName: f.storeLogoFileName || undefined,
        storeAddress: f.storeAddress,
        businessType: f.businessType,
        gstNumber: f.gstNumber || undefined,
        docType: f.docType,
        docNumber: f.docNumber,
        docFrontFileName: f.docFrontFileName,
        docBackFileName: f.docBackFileName || undefined,
        photoBlobKey: uploads.photo?.blobKey, photoContentType: uploads.photo?.contentType, photoSize: uploads.photo?.size,
        storeLogoBlobKey: uploads.logo?.blobKey, storeLogoContentType: uploads.logo?.contentType, storeLogoSize: uploads.logo?.size,
        docFrontBlobKey: uploads.docFront?.blobKey, docFrontContentType: uploads.docFront?.contentType, docFrontSize: uploads.docFront?.size,
        docBackBlobKey: uploads.docBack?.blobKey, docBackContentType: uploads.docBack?.contentType, docBackSize: uploads.docBack?.size,
      }),
    onSuccess: (r) => {
      if (!r.ok) {
        setError(r.error ?? "Application failed.");
        return;
      }
      if (isConvert) {
        if (!r.user) {
          setError("Application failed.");
          return;
        }
        setConvertedUser(r.user);
      }
      setSubmitted(true);
    },
    onError: (e) => setError(String(e)),
  });

  if (submitted) {
    return (
      <div className="seller-app-form min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-[0_8px_30px_rgba(26,54,93,0.08)]">
        <span aria-hidden className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-xl font-bold text-[var(--accent-ink)]">✓</span>
        <h3 className="mt-2 font-display text-xl font-bold text-[var(--text)]">
          {t("sa.doneT")}
        </h3>
        <p className="mx-auto mt-2 max-w-sm text-sm text-[var(--dim)]">{t("sa.doneD")}</p>
        <button type="button" onClick={() => onDone(isConvert ? convertedUser ?? undefined : undefined)} className={primaryBtn + " mt-4"}>
          {isConvert ? t("acc.sellerDash") : t("acc.signIn")}
        </button>
      </div>
    );
  }

  const steps = [t("sa.step1"), t("sa.step2"), t("sa.step3")];

  return (
    <div ref={topRef} className="seller-app-form min-w-0 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[0_8px_30px_rgba(26,54,93,0.08)]">
      <div className="relative overflow-hidden bg-[#12263F]">
        <div aria-hidden className="absolute inset-0 grid grid-cols-4">
          {Object.values(IMAGE_MAP).filter((u) => /\.(webp|jpg|jpeg|png)$/i.test(u)).slice(0, 4).map((u, i) => (
            <img key={i} src={u} alt="" loading="lazy" className="h-full w-full object-cover opacity-70" />
          ))}
        </div>
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-[#12263F]/95 via-[#12263F]/82 to-[#12263F]/45" />
        <div className="relative px-4 py-5 sm:px-6 sm:py-6">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#E3C878]">sheinmart sellers</p>
          <h3 className="mt-1 font-display text-[22px] font-bold leading-tight tracking-tight text-white">{t("sa.title")}</h3>
          <p className="mt-1 max-w-[17rem] text-[13px] leading-relaxed text-white/85">Complete your store details — Customer Service will verify your account.</p>
        </div>
        <div aria-hidden className="relative h-[3px] bg-gradient-to-r from-[var(--gold)] via-[#E3C878] to-[var(--gold)]" />
      </div>
      <div className="p-4 sm:p-6">
      <div className="mt-4">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">
          <span>Step {step} of 3 — {["Personal", "Store", "Documents"][step - 1]}</span>
          <span>{Math.round((step / 3) * 100)}%</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
          <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-300" style={{ width: `${(step / 3) * 100}%` }} />
        </div>
      </div>

      {touched && currentErrors.length > 0 && (
        <div className="mt-4">
          <ValidationSummary
            sectionLabel={`Step ${step} – ${steps[step - 1]}`}
            items={currentErrors.map((e) => ({ label: e.label, msg: e.msg }))}
          />
        </div>
      )}
      {touched && errFor("contact") && step === 1 && (
        <p role="alert" className="mt-3 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">
          ⚠ {errFor("contact")}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-3">
        {step === 1 && (
          <>
            {!isConvert && (
              <>
            <Field label={t("acc.country")}>
              <select value={f.country} onChange={(e) => { const c = e.target.value; setF({ ...f, country: c, state: regionsFor(c) ? "" : f.state }); }} className={errInputCls(!!errFor("country"))} aria-label="Seller country">
                <option value="">{t("acc.countryPh")}</option>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <FieldError msg={errFor("country")} />
            </Field>
            <Field label={t("sa.fullName")}>
              <input autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={errInputCls(!!errFor("name"))} aria-label="Seller full name" />
              <FieldError msg={errFor("name")} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("acc.emailOpt")}>
                <input type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!errFor("email"))} aria-label="Seller email" />
                <FieldError msg={errFor("email")} />
              </Field>
              <Field label={t("sa.password")}>
                <span className="flex gap-1"><input type={showSellerPw ? "text" : "password"} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={`${errInputCls(!!errFor("password"))} min-w-0 flex-1`} aria-label="Seller password" /><button type="button" aria-label="Show or hide password" onClick={() => setShowSellerPw(!showSellerPw)} className="shrink-0 rounded-lg border border-[var(--border)] px-2.5">{showSellerPw ? aEyeOff : aEye}</button></span>
                <FieldError msg={errFor("password")} />
              </Field>
              <Field label={t("sa.phone")}>
                <span className="flex gap-1.5"><span aria-hidden className="flex shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm font-bold text-[var(--text)]">{clientPhoneSpec(f.country) ? `+${clientPhoneSpec(f.country)!.dial}` : "+—"}</span><input inputMode="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder={phonePlaceholder(f.country)} className={`${errInputCls(!!errFor("phone"))} min-w-0 flex-1`} aria-label="Seller mobile number" /></span>
                <FieldError msg={errFor("phone")} />
              </Field>
              <Field label={t("sa.dob")}>
                <input type="date" max={new Date().toISOString().slice(0, 10)} value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} className={errInputCls(!!errFor("dateOfBirth"))} aria-label="Date of birth" />
                <FieldError msg={errFor("dateOfBirth")} />
              </Field>
            </div>
              </>
            )}
            {isConvert && (
              <>
                <div className="min-w-0 border-y border-[var(--border)] py-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("sa.convertAccount")}</p>
                  <dl className="mt-2 divide-y divide-[var(--border)] text-[13px] text-[var(--text)]">
                    <div className="flex min-w-0 gap-3 py-2 first:pt-0 last:pb-0"><dt className="w-[4.5rem] shrink-0 text-[var(--dim)]">{t("sa.fullName")}</dt><dd className="min-w-0 break-words font-semibold">{convertUser!.name}</dd></div>
                    {convertUser!.email ? (
                      <div className="flex min-w-0 gap-3 py-2 first:pt-0 last:pb-0"><dt className="w-[4.5rem] shrink-0 text-[var(--dim)]">{t("sa.email")}</dt><dd className="min-w-0 break-all font-semibold">{convertUser!.email}</dd></div>
                    ) : null}
                    {convertUser!.phone ? (
                      <div className="flex min-w-0 gap-3 py-2 first:pt-0 last:pb-0"><dt className="w-[4.5rem] shrink-0 text-[var(--dim)]">{t("sa.phone")}</dt><dd className="min-w-0 break-all font-semibold">{convertUser!.phone}</dd></div>
                    ) : null}
                    {accountCountry ? (
                      <div className="flex min-w-0 gap-3 py-2 first:pt-0 last:pb-0"><dt className="w-[4.5rem] shrink-0 text-[var(--dim)]">{t("acc.country")}</dt><dd className="min-w-0 break-words font-semibold">{accountCountry}</dd></div>
                    ) : null}
                  </dl>
                </div>
                {needsCountry && (
                  <Field label={t("acc.country")}>
                    <select value={f.country} onChange={(e) => { const c = e.target.value; setF({ ...f, country: c, state: regionsFor(c) ? "" : f.state }); }} className={errInputCls(!!errFor("country"))} aria-label="Seller country">
                      <option value="">{t("acc.countryPh")}</option>
                      {COUNTRIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <FieldError msg={errFor("country")} />
                  </Field>
                )}
                <Field label={t("sa.dob")}>
                  <input type="date" max={new Date().toISOString().slice(0, 10)} value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} className={errInputCls(!!errFor("dateOfBirth"))} aria-label="Date of birth" />
                  <FieldError msg={errFor("dateOfBirth")} />
                </Field>
              </>
            )}
            <Field label={t("sa.address")}>
              <textarea rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} className={errInputCls(!!errFor("address"))} aria-label="Home address" />
              <FieldError msg={errFor("address")} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("sa.city")}>
                <input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} className={errInputCls(!!errFor("city"))} aria-label="Seller city" />
                <FieldError msg={errFor("city")} />
              </Field>
              <Field label={t("sa.state")}>
                {regionsFor(f.country) ? (
                  <select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} className={inputCls} aria-label="Seller state">
                    <option value="">—</option>
                    {regionsFor(f.country)!.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                ) : (
                  <input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} className={inputCls} aria-label="Seller state" />
                )}
                <FieldError msg={errFor("state")} />
              </Field>
              <Field label={t("sa.pin")}>
                <input inputMode="numeric" maxLength={20} value={f.pinCode} onChange={(e) => setF({ ...f, pinCode: e.target.value })} className={errInputCls(!!errFor("pinCode"))} aria-label="Seller PIN code" />
                <FieldError msg={errFor("pinCode")} />
              </Field>
            </div>
            <FileNameField kind="photo" onUpload={(info) => setUploads((u) => ({ ...u, photo: info }))}
              label={t("sa.photo")}
              value={f.photoFileName}
              onChange={(name) => setF({ ...f, photoFileName: name })}
            />
          </>
        )}

        {step === 2 && (
          <>
            <Field label={t("sa.storeName")}>
              <input value={f.storeName} onChange={(e) => setF({ ...f, storeName: e.target.value })} placeholder="e.g. Sharma Fashion Store" className={errInputCls(!!errFor("storeName"))} aria-label="Store name" />
              <FieldError msg={errFor("storeName")} />
            </Field>
            <Field label={t("sa.storeDesc")}>
              <textarea rows={3} value={f.storeDescription} onChange={(e) => setF({ ...f, storeDescription: e.target.value })} placeholder={t("sa.storeDescPh")} className={errInputCls(!!errFor("storeDescription"))} aria-label="Store description" />
              <FieldError msg={errFor("storeDescription")} />
            </Field>
            <Field label={t("sa.storeAddress")}>
              <textarea rows={2} value={f.storeAddress} onChange={(e) => setF({ ...f, storeAddress: e.target.value })} className={errInputCls(!!errFor("storeAddress"))} aria-label="Store address" />
              <FieldError msg={errFor("storeAddress")} />
            </Field>
            <Field label={t("sa.businessType")}>
                <select value={f.businessType} onChange={(e) => setF({ ...f, businessType: e.target.value })} className={inputCls} aria-label="Business type">
                  <option>Individual</option>
                  <option>Proprietorship</option>
                  <option>Partnership</option>
                  <option>Private Limited Company</option>
                  <option>Other</option>
                </select>
              </Field>
          </>
        )}

        {step === 3 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("sa.docType")}>
                <select
                  value={f.docType}
                  onChange={(e) => setF({ ...f, docType: e.target.value as typeof f.docType })}
                  className={inputCls}
                  aria-label="Document type"
                >
                  <option>Aadhaar Card</option>
                  <option>Ration Card</option>
                  <option>PAN Card</option>
                  <option>Voter ID</option>
                  <option>Passport</option>
                  <option>National ID Card</option>
                </select>
              </Field>
              <Field label={t("sa.docNumber")}>
                <input value={f.docNumber} onChange={(e) => setF({ ...f, docNumber: e.target.value })} className={errInputCls(!!errFor("docNumber"))} aria-label="Document number" />
                <FieldError msg={errFor("docNumber")} />
              </Field>
            </div>
            <div>
              <FileNameField kind="docFront" onUpload={(info) => setUploads((u) => ({ ...u, docFront: info }))}
                label={t("sa.docFront")}
                required
                value={f.docFrontFileName}
                onChange={(name) => setF({ ...f, docFrontFileName: name })}
              />
              <FieldError msg={errFor("docFrontFileName")} />
            </div>
            <FileNameField kind="docBack" onUpload={(info) => setUploads((u) => ({ ...u, docBack: info }))}
              label={t("sa.docBack")}
              value={f.docBackFileName}
              onChange={(name) => setF({ ...f, docBackFileName: name })}
            />
            <p className="border-l-2 border-[var(--gold)] px-3 py-1 text-xs leading-relaxed text-[var(--dim)]">
              {t("sa.docNote2")}
            </p>
          </>
        )}
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">{error}</p>}
      <div className="mt-5 flex gap-2.5 border-t border-[var(--border)] pt-4">
        {step > 1 && (
          <button type="button" onClick={() => { setStep(step - 1); setTouched(false); setError(null); window.scrollTo(0, 0); }} className={ghostBtn}>
            {t("sa.back")}
          </button>
        )}
        {step < 3 && (
          <button
            type="button"
            className={primaryBtn + " min-h-12 flex-1 rounded-xl! text-[15px]"}
            onClick={() => {
              setTouched(true);
              const errs = stepErrors(step);
              if (errs.length > 0) {
                setError(null);
                topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                return;
              }
              setTouched(false);
              setError(null);
              setStep(step + 1);
              window.scrollTo(0, 0);
            }}
          >
            {t("sa.continue")}
          </button>
        )}
        {step === 3 && (
          <button
            type="button"
            disabled={apply.isPending}
            className={primaryBtn + " min-h-12 flex-1 rounded-xl! text-[15px]"}
            onClick={() => {
              // Check every step; jump back to the first step with problems
              // and name exactly what is missing or wrong there.
              for (const s of [1, 2, 3]) {
                if (stepErrors(s).length > 0) {
                  setStep(s);
                  setTouched(true);
                  setError(null);
                  topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  return;
                }
              }
              setError(null);
              apply.mutate();
            }}
          >
            {apply.isPending ? t("sa.submitting") : t("sa.submit")}
          </button>
        )}
      </div>
      </div>
    </div>
  );
}

/* ------------------------------ Auth / Account ---------------------------- */

function VerificationBanner({ user }: { user: NonNullable<User> }) {
  const { t } = useUi();
  const [showRefill, setShowRefill] = useState(false);
  if (user.role !== "seller") return null;
  if (user.verificationStatus === "pending") {
    return (
      <div className="mt-4 rounded-xl bg-[var(--amber-bg)] px-4 py-3 text-sm text-[var(--text)]">
        <strong>⏳ {t("acc.pendingT")}</strong>
        <p className="mt-0.5">{t("acc.pendingD")}</p>
      </div>
    );
  }
  if (user.verificationStatus === "rejected") {
    if (showRefill) {
      return (
        <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <SellerApplicationForm convertUser={user} onDone={() => window.location.reload()} />
        </div>
      );
    }
    return (
      <div className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <strong>{t("acc.rejectedT")}</strong>
        <p className="mt-0.5">{t("acc.rejectedD")}</p>
        <button type="button" onClick={() => setShowRefill(true)} className="mt-3 rounded-full bg-rose-600 px-4 py-2 text-sm font-bold text-white">
          Fill the form again
        </button>
      </div>
    );
  }
  if (user.verificationStatus === "approved") {
    return (
      <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
        <strong>{t("acc.approvedT")}</strong>
        <p className="mt-0.5">{t("acc.approvedD")}</p>
      </div>
    );
  }
  return null;
}


/* Self-service change password (buyer / seller / admin): current required. */
function ChangeMyPasswordPanel({ userId, onDone }: { userId: number; onDone?: () => void }) {
  const { t } = useUi();
  const [f, setF] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [touched, setTouched] = useState(false);
  const [serverErr, setServerErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  type CpErr = { key: string; label: string; msg: string };
  function errs(): CpErr[] { const e: CpErr[] = []; if (!f.currentPassword) e.push({ key: "currentPassword", label: t("cp.current"), msg: t("cp.val.currentMissing") }); if (!f.newPassword) e.push({ key: "newPassword", label: t("cp.new"), msg: t("cp.val.newMissing") }); else if (f.newPassword.length < 8) e.push({ key: "newPassword", label: t("cp.new"), msg: t("cp.val.newShort") }); if (f.confirmPassword !== f.newPassword) e.push({ key: "confirmPassword", label: t("cp.confirm"), msg: t("cp.val.mismatch") }); return e; }
  const errFor = (k: string) => touched ? errs().find((e) => e.key === k)?.msg : undefined;
  const mut = useMutation({ mutationFn: () => api.changeMyPassword({ userId, currentPassword: f.currentPassword, newPassword: f.newPassword }), onSuccess: (r) => { if (!r.ok) { setServerErr(r.error ?? "Failed."); setOk(null); return; } setServerErr(null); setOk(t("cp.ok")); setF({ currentPassword: "", newPassword: "", confirmPassword: "" }); setTouched(false); onDone?.(); }, onError: (e) => setServerErr(String(e)) });
  return (
    <form className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4" noValidate onSubmit={(e) => { e.preventDefault(); setTouched(true); setServerErr(null); if (errs().length > 0) return; mut.mutate(); }}>
      <h3 className="flex items-center gap-2 font-display font-bold text-[var(--text)]">{aKey} {t("cp.title")}</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">{t("cp.sub")}</p>
      {touched && errs().length > 0 && <div className="mt-3"><ValidationSummary sectionLabel={t("cp.title")} items={errs().map((e) => ({ label: e.label, msg: e.msg }))} /></div>}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label={t("cp.current")}><input type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} className={errInputCls(!!errFor("currentPassword"))} aria-label="Your current password" /><FieldError msg={errFor("currentPassword")} /></Field>
        <Field label={t("cp.new")}><input type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} className={errInputCls(!!errFor("newPassword"))} aria-label="Your new password" /><FieldError msg={errFor("newPassword")} /></Field>
        <Field label={t("cp.confirm")}><input type="password" autoComplete="new-password" value={f.confirmPassword} onChange={(e) => setF({ ...f, confirmPassword: e.target.value })} className={errInputCls(!!errFor("confirmPassword"))} aria-label="Confirm your new password" /><FieldError msg={errFor("confirmPassword")} /></Field>
      </div>
      {serverErr && <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-rose-600">{aWarn} {serverErr}</p>}
      {ok && <p role="status" className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {ok}</p>}
      <button type="submit" disabled={mut.isPending} className={primaryBtn + " mt-3"}>{t("cp.btn")}</button>
    </form>
  );
}

// Signed blob URLs for private files. The server will soon require a
// signature on private blob prefixes; getBlobSignedUrl returns {ok, url}
// with no expiry in its contract, so each key's signed URL is cached for
// 5 minutes. When signing is unavailable (action not deployed yet, or a
// failed call) the direct URL is used instead, so images keep working
// until the server starts enforcing signatures.
const signedBlobCache = new Map<string, { url: string; exp: number }>();
async function fetchSignedBlobUrl(key: string): Promise<string | null> {
  const hit = signedBlobCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.url;
  try {
    const r: any = await api.getBlobSignedUrl({ key });
    if (r?.ok && r?.url) {
      signedBlobCache.set(key, { url: r.url, exp: Date.now() + 5 * 60 * 1000 });
      return r.url;
    }
  } catch { /* fall through to the direct URL */ }
  return null;
}
function blobKeyFromUrl(url: string | null): string | null {
  if (!url) return null;
  if (url.includes("?sig=") || url.includes("signature=")) return null;
  const i = url.indexOf("/blobs/");
  if (i < 0) return null;
  const key = decodeURIComponent(url.slice(i + 7));
  if (key.startsWith("header-logo/")) return null;
  return key;
}
function useSignedBlobUrl(directUrl: string | null, enabled: boolean): string | null {
  const key = blobKeyFromUrl(directUrl);
  const q = useQuery({
    queryKey: ["signed-blob", key],
    queryFn: () => fetchSignedBlobUrl(key!),
    enabled: enabled && !!key,
    staleTime: 5 * 60 * 1000,
  });
  if (!key) return directUrl;
  return q.data ?? directUrl;
}

/* --------- Seller profile photo & store logo (display + change) --------- */

// Shows the seller's stored profile photo / store logo (real uploaded file,
// fetched through getMyDocumentUrl — the same blob storage used at signup),
// or a clean initial-letter tile when no file is on record.
function SellerMediaImage({
  sellerId,
  kind,
  hasFile,
  fallbackText,
  className,
}: {
  sellerId: number;
  kind: "photo" | "logo";
  hasFile: boolean;
  fallbackText: string;
  className: string;
}) {
  const doc = useQuery({
    queryKey: ["my-doc", sellerId, kind],
    queryFn: () => api.getMyDocumentUrl({ sellerId, kind }),
    enabled: hasFile,
  });
  const directUrl = doc.data?.url ?? null;
  const url = useSignedBlobUrl(directUrl, hasFile);
  const isImg = (doc.data?.contentType ?? "").startsWith("image/");
  if (hasFile && url && isImg) {
    return <img src={url} alt="" className={`${className} object-cover`} />;
  }
  return (
    <span
      aria-hidden
      className={`${className} flex items-center justify-center bg-[var(--accent)] font-display font-bold text-[var(--accent-ink)]`}
    >
      {fallbackText.charAt(0).toUpperCase()}
    </span>
  );
}

// One editable image (profile photo OR store logo). On open it shows ONLY
// the current image with a plain "Change Photo" / "Change Logo" button —
// no upload control is dumped on the page. Tapping Change reveals the
// upload control (file pick + Save + Cancel) for THIS item only; on Save
// it uploads through the same uploadSellerDocument + saveDocumentUploads
// storage used at registration (so every screen reading the seller record
// updates at once) and collapses back to the plain Change-button view.
// Same validation as always: image types only, 12 MB size limit.
function MediaEditRow({
  user,
  kind,
  onUpdated,
}: {
  user: NonNullable<User>;
  kind: "photo" | "logo";
  onUpdated?: (u: NonNullable<User>) => void;
}) {
  const { t } = useUi();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // Collapsed by default: only the "Change Photo" / "Change Logo" button
  // shows. Tapping it reveals the upload controls for this item.
  const [editing, setEditing] = useState(false);
  const isPhoto = kind === "photo";
  const label = isPhoto ? t("sd.photoFile") : t("sd.logoFile");
  const hasFile = isPhoto ? user.hasPhotoFile : user.hasLogoFile;
  const fileName = isPhoto ? user.photoFileName : user.storeLogoFileName;
  const fallbackText = isPhoto ? user.name : (user.storeName ?? user.name);
  const shapeCls = isPhoto
    ? "h-16 w-16 shrink-0 rounded-full text-xl"
    : "h-16 w-16 shrink-0 rounded-xl text-xl";

  function clearPick() {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    setFile(null);
  }

  function pick(f: File | undefined) {
    setSaved(false);
    setErr(null);
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      setErr(t("prof.notImage"));
      return;
    }
    if (f.size > 12 * 1024 * 1024) {
      setErr(t("prof.tooLargeRaw"));
      return;
    }
    clearPick();
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  async function save() {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const prepared = await compressImage(file);
      const asFile =
        prepared instanceof File
          ? prepared
          : new File([prepared], file.name.replace(/\.(png|webp)$/i, ".jpg"), {
              type: prepared.type || file.type,
            });
      const enc = await fileToBase64(asFile);
      if (enc.dataBase64.length > 5800000) {
        setErr(t("sa.tooLarge"));
        setBusy(false);
        return;
      }
      const r = await api.uploadSellerDocument({
        fileName: file.name,
        contentType: enc.mimeType,
        dataBase64: enc.dataBase64,
        kind,
      });
      if (!r.ok || !r.blobKey) {
        setErr(r.error ?? t("sa.tooLarge"));
        setBusy(false);
        return;
      }
      await api.saveDocumentUploads(
        isPhoto
          ? {
              sellerId: user.id,
              photoBlobKey: r.blobKey,
              photoFileName: r.fileName,
              photoContentType: r.contentType,
              photoSize: r.size,
            }
          : {
              sellerId: user.id,
              storeLogoBlobKey: r.blobKey,
              storeLogoFileName: r.fileName,
              storeLogoContentType: r.contentType,
              storeLogoSize: r.size,
            },
      );
      queryClient.invalidateQueries({ queryKey: ["my-doc", user.id, kind] });
      queryClient.invalidateQueries({ queryKey: ["admin-doc"] });
      queryClient.invalidateQueries({ queryKey: ["admin-doc-view"] });
      queryClient.invalidateQueries({ queryKey: ["seller-applications"] });
      clearPick();
      setSaved(true);
      setEditing(false);
      onUpdated?.(
        isPhoto
          ? { ...user, photoFileName: r.fileName, hasPhotoFile: true }
          : { ...user, storeLogoFileName: r.fileName, hasLogoFile: true },
      );
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex min-w-0 items-center gap-3">
        {preview ? (
          <img src={preview} alt={label} className={`${shapeCls} object-cover`} />
        ) : (
          <SellerMediaImage
            sellerId={user.id}
            kind={kind}
            hasFile={hasFile}
            fallbackText={fallbackText}
            className={shapeCls}
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-bold text-[var(--text)]">{label}</p>
          <p className="truncate text-xs text-[var(--dim)]">
            {file ? file.name : (fileName ?? t("prof.noImage"))}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!editing ? (
              <button
                type="button"
                onClick={() => {
                  setEditing(true);
                  setSaved(false);
                  setErr(null);
                }}
                aria-label={isPhoto ? t("prof.changePhoto") : t("prof.changeLogo")}
                className={ghostBtn + " px-3 py-1.5 text-xs"}
              >
                {isPhoto ? t("prof.changePhoto") : t("prof.changeLogo")}
              </button>
            ) : (
              <>
                <label className={ghostBtn + " cursor-pointer px-3 py-1.5 text-xs"}>
                  {t("prof.chooseImage")}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    aria-label={t("prof.chooseImage")}
                    onChange={(e) => {
                      pick(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                {file && (
                  <button
                    type="button"
                    onClick={save}
                    disabled={busy}
                    aria-label={`${t("prof.save")} ${label}`}
                    className={primaryBtn + " px-3 py-1.5 text-xs"}
                  >
                    {busy ? t("sa.uploading") : t("prof.save")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearPick();
                    setErr(null);
                    setEditing(false);
                  }}
                  disabled={busy}
                  aria-label={`${t("prof.cancel")} ${label}`}
                  className="px-2 py-1.5 text-xs font-semibold text-[var(--dim)]"
                >
                  {t("prof.cancel")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {err && <FieldError msg={err} />}
      {saved && !file && (
        <p
          role="status"
          className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]"
        >
          ✓ {t("prof.saved")}
        </p>
      )}
    </div>
  );
}

// Profile media section for a signed-in account: the profile photo for
// every account, plus the store logo for sellers — both editable in one
// place (the Account → Profile section and the Seller "My" tab share
// this). Rendered ONLY inside the Profile section, never dumped on the
// Account menu itself.
function SellerMediaEditor({
  user,
  onUpdated,
}: {
  user: NonNullable<User>;
  onUpdated?: (u: NonNullable<User>) => void;
}) {
  const { t } = useUi();
  const isSeller = user.role === "seller";
  return (
    <section
      aria-label={isSeller ? t("prof.title") : t("prof.titlePhotoOnly")}
      className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4"
    >
      <h3 className="flex items-center gap-2 font-display font-bold text-[var(--text)]">{aImage} {isSeller ? t("prof.title") : t("prof.titlePhotoOnly")}</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">{isSeller ? t("prof.sub") : t("prof.subPhotoOnly")}</p>
      <div className={`mt-3 grid min-w-0 gap-3 ${isSeller ? "sm:grid-cols-2" : ""}`}>
        <MediaEditRow user={user} kind="photo" onUpdated={onUpdated} />
        {isSeller && <MediaEditRow user={user} kind="logo" onUpdated={onUpdated} />}
      </div>
    </section>
  );
}

// Store logo thumbnail for Admin cards (seller list / wallet store cards):
// reads the same seller record via adminGetDocumentUrl, initial fallback.
function AdminSellerLogo({
  adminId,
  sellerId,
  hasFile,
  fallbackText,
}: {
  adminId: number;
  sellerId: number;
  hasFile: boolean;
  fallbackText: string;
}) {
  const doc = useQuery({
    queryKey: ["admin-doc", adminId, sellerId, "logo"],
    queryFn: () => api.adminGetDocumentUrl({ adminId, sellerId, kind: "logo" }),
    enabled: hasFile,
  });
  const directUrl = doc.data?.url ?? null;
  const url = useSignedBlobUrl(directUrl, hasFile);
  const isImg = (doc.data?.contentType ?? "").startsWith("image/");
  if (hasFile && url && isImg) {
    return <img src={url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />;
  }
  return (
    <span
      aria-hidden
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-display font-bold text-[var(--accent-ink)]"
    >
      {fallbackText.charAt(0).toUpperCase()}
    </span>
  );
}

// Google "G" logo for the Continue with Google button (brand colours).
const GoogleGIcon = (
  <svg aria-hidden viewBox="0 0 48 48" className="h-5 w-5 shrink-0">
    <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.5 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.5 6.1 29.3 4 24 4 16.3 4 9.7 8.1 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.6-5.6C29.2 34.9 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.6 5.1C9.7 39.9 16.3 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.6 5.6C36.3 39.1 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
  </svg>
);

// Account page icons: professional outline style matching the drawer
// set (24×24 stroke, no emojis).
const aMail = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></svg>);
const aPhone = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18.5h2" /></svg>);
const aGlobe = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z" /></svg>);
const aStore = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M4 8 5.5 3h13L20 8" /><path d="M4 8v12h16V8" /><path d="M9 20v-5h6v5" /></svg>);
const aGrid = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></svg>);
const aShipBox = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M3 8.5 12 4l9 4.5V16L12 20.5 3 16V8.5Z" /><path d="M3 8.5 12 13l9-4.5" /><path d="M12 13v7.5" /></svg>);
const aTruck = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M1.5 6h12.5v10H1.5z" /><path d="M14 10h3.5l3 3.5V16H14" /><circle cx="6" cy="18" r="1.7" /><circle cx="17" cy="18" r="1.7" /></svg>);
const aCheckCircle = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" /></svg>);
const aCardClock = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M2.5 10h19" /><circle cx="17" cy="15" r="2.6" /><path d="M17 13.4v1.6h1.1" /></svg>);
const aCoins = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><ellipse cx="12" cy="5.8" rx="7.5" ry="2.6" /><path d="M4.5 5.8v5.2c0 1.4 3.4 2.6 7.5 2.6s7.5-1.2 7.5-2.6V5.8" /><path d="M4.5 11v5.2c0 1.4 3.4 2.6 7.5 2.6s7.5-1.2 7.5-2.6V11" /></svg>);
const aCart = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M2.5 3.5h2.3l2.6 12.2h10.2l2.1-8.2H7" /><circle cx="9.5" cy="20" r="1.6" /><circle cx="17.5" cy="20" r="1.6" /></svg>);
const aCalendar = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 9.5h18M8 3v3.5M16 3v3.5" /><path d="M8 14.5h.01M12 14.5h.01M16 14.5h.01M8 18h.01M12 18h.01M16 18h.01" /></svg>);
const aMoneyBag = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M9.8 6.2C9.8 4.6 10.7 3.5 12 3.5s2.2 1.1 2.2 2.7" /><path d="M5.5 9.5h13c.7 2.3 1.5 4.2 1.5 6a6.5 6.5 0 0 1-6.5 6H10A6.5 6.5 0 0 1 3.5 15.5c0-1.8.8-3.7 2-6Z" /><path d="M12 11.5v5.5M13.2 12.3c-.7-.7-2.1-.6-2.6.2-.5.8.4 1.4 1.4 1.7 1.2.3 2.1 1 1.6 1.8-.5.9-2 .9-2.8.2" /></svg>);
const aDownload = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M4 21h16" /></svg>);
const aUpload = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M4 21h16" /></svg>);
const aHourglass = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M6 3h12" /><path d="M6 21h12" /><path d="M6 3c0 6 4 7.5 6 9-2 1.5-6 3-6 9" /><path d="M18 3c0 6-4 7.5-6 9 2 1.5 6 3 6 9" /></svg>);
const aHome = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M3 11 12 4l9 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M9.5 20v-5h5v5" /></svg>);
const aBag = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M5.5 8h13l-1 12.5h-11L5.5 8Z" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10" /></svg>);
const aReceipt = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21V3Z" /><path d="M9 8h6M9 12h6" /></svg>);
const aWallet = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="3" y="6" width="18" height="14" rx="2" /><path d="M3 10h18" /><path d="M16 15h2" /></svg>);
const aChat = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M4 5h16v11H9l-5 4V5Z" /><path d="M8 9h8M8 12h5" /></svg>);
const aArrowLeft = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M19 12H5" /><path d="M11 6l-6 6 6 6" /></svg>);
const aUser = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg>);
const aIdCard = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="10" r="2" /><path d="M5.5 16c0.8-1.6 1.8-2.2 3-2.2s2.2 0.6 3 2.2" /><path d="M14.5 9.5h4M14.5 13h4" /></svg>);
const aGear = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><circle cx="12" cy="12" r="3.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 5l2.1 2.1M16.9 16.9 19 19M19 5l-2.1 2.1M7.1 16.9 5 19" /></svg>);
const aLogout = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M15 4h4v16h-4" /><path d="M3 12h11M10 8l4 4-4 4" /></svg>);
const aImage = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m5 19 5-5 3 3 2-2 4 4" /></svg>);
const aKey = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><circle cx="7.5" cy="15.5" r="4" /><path d="M10.5 12.5 20 3" /><path d="M16 7l2.5 2.5M18.5 4.5l1.5 1.5" /></svg>);
const aCrown = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M3 8l4 3.5L12 5l5 6.5L21 8l-1.5 10h-15L3 8Z" /><path d="M5.5 21h13" /></svg>);
const aWarn = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><path d="M12 4 22 20H2L12 4Z" /><path d="M12 10v4" /><path d="M12 17h.01" /></svg>);
const aEye = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></svg>);
const aEyeOff = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /><path d="m4 4 16 16" /></svg>);

function PrefsCard({
  lang,
  currency,
  enabledLangs,
  enabledCurrencies,
  onLangChange,
  onCurrencyChange,
}: {
  lang: Lang;
  currency: Currency;
  enabledLangs: Lang[];
  enabledCurrencies: Currency[];
  onLangChange: (l: Lang) => void;
  onCurrencyChange: (c: Currency) => void;
}) {
  const { t } = useUi();
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_8px_30px_rgba(15,23,42,0.08)]">
      <h3 className="flex items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{aGlobe} {t("pref.title")}</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">{t("pref.sub")}</p>
      {enabledLangs.length > 1 && (
      <div className="mt-4">
        <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{t("header.language")}</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("header.language")}>
          {enabledLangs.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={lang === l}
              onClick={() => onLangChange(l)}
              className={`rounded-full px-4 py-2 text-sm font-bold ${lang === l ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}
            >
              {l === "en" ? "EN" : l === "hi" ? "हिंदी" : "عربي"}
            </button>
          ))}
        </div>
      </div>
      )}
      {enabledCurrencies.length > 1 && (
      <div className="mt-4">
        <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{t("header.currency")}</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("header.currency")}>
          {enabledCurrencies.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={currency === c}
              onClick={() => onCurrencyChange(c)}
              className={`rounded-full px-4 py-2 text-sm font-bold ${currency === c ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}
            >
              {c === "INR" ? "₹ INR" : c === "USD" ? "$ USD" : "USDT"}
            </button>
          ))}
        </div>
      </div>
      )}
    </section>
  );
}

function AccountView({
  user,
  onAuth,
  onSignOut,
  onGoSeller,
  onGoAdmin,
  onGoSupport,
  onUserUpdated,
  onLangChange,
  onCurrencyChange,
  storeName,
  externalError,
  headerLogoUrl,
  convertIntentUserId,
  onConvertIntentConsumed,
}: {
  user: User;
  onAuth: (u: NonNullable<User>, token?: string) => void;
  onSignOut: () => void;
  onGoSeller: () => void;
  onGoAdmin: () => void;
  onGoSupport?: () => void;
  onUserUpdated?: (u: NonNullable<User>) => void;
  convertIntentUserId?: number | null;
  onConvertIntentConsumed?: () => void;
  onLangChange: (l: Lang) => void;
  onCurrencyChange: (c: Currency) => void;
  storeName: string;
  externalError?: string | null;
  headerLogoUrl?: string;
}) {
  const { t, lang, currency, enabledLangs, enabledCurrencies } = useUi();
  // Google sign-in availability comes from the backend (env-configured);
  // the button stays hidden until the owner sets it up.
  const googleSettingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const myPlanQ = useQuery({ queryKey: ["seller-plan", user?.id], queryFn: () => api.getSellerPlan({ sellerId: user!.id }), enabled: !!user && user.role === "seller" });
  const myPlan = myPlanQ.data ?? null;
  const myTheme = planTheme(myPlan?.planId);
  const googleEnabled = googleSettingsQ.data?.googleSignInEnabled ?? false;
  const [mode, setMode] = useState<"login" | "register" | "admin">("login");
  const [role, setRole] = useState<"buyer" | "seller">("buyer");
  const [method, setMethod] = useState<"gmail" | "mobile">("gmail");
  const [form, setForm] = useState({ name: "", email: "", password: "", phone: "", country: "" });
  const [error, setError] = useState<string | null>(null);
  const [authTouched, setAuthTouched] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [showAuthPw, setShowAuthPw] = useState(false);
  const [showConvertForm, setShowConvertForm] = useState(false);
  // Buyer → seller shift entry: the intent (convertIntentUserId, set
  // by App) is consumed during render just below, after the section
  // state exists — so the first paint is already the seller form.
  // Notice shown on the sign-in page after a registration completes
  // (buyer register, or a seller application) — the account is NOT
  // auto-logged-in; the customer signs in from here instead.
  const [authNote, setAuthNote] = useState<string | null>(null);
  const [forgotId, setForgotId] = useState("");
  const [forgotStore, setForgotStore] = useState("");
  const [forgotNewPw, setForgotNewPw] = useState("");
  const [forgotNewPw2, setForgotNewPw2] = useState("");
  const [forgotErr, setForgotErr] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  // Forgot-password panel belongs to the sign-in form only: close it
  // whenever the user switches tab (Sign in / Register / Admin) or
  // switches the Gmail/Mobile method, so it never lingers below the form.
  useEffect(() => {
    setShowForgot(false);
    setForgotSent(false);
    setForgotErr(null);
  }, [mode, method]);
  // Signed-in Account is a tidy menu ("menu") with a separate Profile
  // section ("profile") inside it — photo/logo/password editing lives
  // ONLY in the Profile section, never dumped on the menu itself.
  const [section, setSection] = useState<"menu" | "profile" | "preferences">("menu");
  // A customer on a temporary (Admin/Customer-Service-set) password is
  // taken straight to the Profile section, where the Change Password
  // form lives — the must-change-password notice flow is unchanged.
  useEffect(() => {
    if (user?.mustChangePassword) setSection("profile");
  }, [user?.mustChangePassword]);
  // Consumed during render, NOT in an effect (an effect would paint
  // the menu/profile first): the first paint after a Become a Seller
  // click IS the encouraging intro animation, and the seller form
  // opens from it — via Continue or automatically after 3 s. The
  // intent is cleared by effect once mounted, so a later account
  // visit (or a different buyer) never auto-opens anything.
  const [showConvertIntro, setShowConvertIntro] = useState(false);
  if (convertIntentUserId != null && user?.role === "buyer" && convertIntentUserId === user.id && !showConvertForm && !showConvertIntro) {
    setShowConvertIntro(true);
    setSection("menu");
  }
  // Intro auto-advance: the form opens on its own once the animation
  // has played; Continue jumps straight there, Maybe later closes
  // the intro onto the account menu.
  useEffect(() => {
    if (!showConvertIntro) return;
    const t = window.setTimeout(() => { setShowConvertIntro(false); setShowConvertForm(true); }, 3000);
    return () => window.clearTimeout(t);
  }, [showConvertIntro]);
  useEffect(() => {
    if (convertIntentUserId != null) onConvertIntentConsumed?.();
  }, [convertIntentUserId]);
  const forgotMut = useMutation({ mutationFn: () => api.requestPasswordReset({ identifier: forgotId.trim(), storeName: forgotStore.trim() || undefined, lang, newPassword: forgotNewPw || undefined }), onSuccess: () => { setForgotSent(true); setForgotErr(null); }, onError: () => { setForgotSent(true); setForgotErr(null); } });
  const hasAdmin = useQuery({
    queryKey: ["has-admin"],
    queryFn: () => api.hasAdmin({}),
    enabled: !user,
  });

  // Written per-field validation for the login / buyer-register / admin
  // forms. The identifier in use (Gmail or mobile) is required; the other
  // one is optional but must be valid when filled.
  type AuthErr = { key: string; label: string; msg: string };
  function authErrors(): AuthErr[] {
    const errs: AuthErr[] = [];
    if (mode === "register" && !form.country)
      errs.push({ key: "country", label: t("acc.country"), msg: t("val.country") });
    if (mode !== "login" && form.name.trim().length < 2)
      errs.push({ key: "name", label: t("acc.name"), msg: t("val.name") });
    if (mode === "admin") {
      if (!form.email.trim())
        errs.push({ key: "email", label: t("acc.email"), msg: t("val.emailMissing") });
      else if (!isEmailOk(form.email))
        errs.push({ key: "email", label: t("acc.email"), msg: t("val.email") });
    } else if (method === "gmail") {
      if (!form.email.trim() && mode === "login")
        errs.push({ key: "email", label: t("auth.identifierGmail"), msg: t("val.emailMissing") });
      if (!form.email.trim() && mode === "register" && !form.phone.trim())
        errs.push({ key: "contact", label: `${t("auth.withGmail")} / ${t("auth.withMobile")}`, msg: t("val.oneContact") });
      if (form.email.trim() && !isEmailOk(form.email))
        errs.push({ key: "email", label: t("acc.email"), msg: t("val.email") });
      if (form.phone.trim() && !(mode === "register" ? phoneValidForCountry(form.phone, form.country) : phoneValidForCountry(form.phone, null)))
        errs.push({ key: "phone", label: t("acc.mobileOpt"), msg: t("val.phoneCountry") });
    } else {
      if (!form.phone.trim() && mode === "login")
        errs.push({ key: "phone", label: t("auth.identifierMobile"), msg: t("val.phoneMissing") });
      if (!form.phone.trim() && mode === "register" && !form.email.trim())
        errs.push({ key: "contact", label: `${t("auth.withGmail")} / ${t("auth.withMobile")}`, msg: t("val.oneContact") });
      if (form.phone.trim() && !(mode === "register" ? phoneValidForCountry(form.phone, form.country) : phoneValidForCountry(form.phone, null)))
        errs.push({ key: "phone", label: t("acc.mobileReq"), msg: t("val.phoneCountry") });
      if (form.email.trim() && !isEmailOk(form.email))
        errs.push({ key: "email", label: t("acc.emailOpt"), msg: t("val.email") });
    }
    if (!form.password)
      errs.push({ key: "password", label: t("acc.password"), msg: t("val.passwordMissing") });
    else if (mode !== "login" && form.password.length < 8)
      errs.push({ key: "password", label: t("acc.password"), msg: t("val.password") });
    return errs;
  }
  const shownAuthErrors = authTouched ? authErrors() : [];
  const authErrFor = (key: string) =>
    authTouched ? authErrors().find((e) => e.key === key)?.msg : undefined;

  const login = useMutation({
    mutationFn: () =>
      api.login({
        identifier: method === "gmail" ? form.email.trim() : form.phone.trim(),
        password: form.password,
      }),
    onSuccess: (r) => {
      if (!r.ok || !r.user) setError(r.error ?? "Login failed.");
      else onAuth(r.user, r.token);
    },
    onError: (e) => setError(String(e)),
  });
  const register = useMutation({
    mutationFn: () =>
      api.register({
        name: form.name,
        email: form.email.trim() || undefined,
        password: form.password,
        role: "buyer",
        phone: form.phone.trim() || undefined,
        country: form.country,
      }),
    onSuccess: (r) => {
      if (!r.ok || !r.user) setError(r.error ?? "Registration failed.");
      else {
        setAuthNote(t("acc.registeredOk"));
        setForm((f) => ({ ...f, password: "" }));
        setError(null);
        setAuthTouched(false);
        setMode("login");
      }
    },
    onError: (e) => setError(String(e)),
  });
  const createAdmin = useMutation({
    mutationFn: () =>
      api.createAdmin({ name: form.name, email: form.email, password: form.password }),
    onSuccess: (r) => {
      if (!r.ok || !r.user) setError(r.error ?? "Admin creation failed.");
      else onAuth(r.user, r.token);
    },
    onError: (e) => setError(String(e)),
  });

  if (user) {
    const loginId = user.email ?? (user.phone ? fmtPhone(user.phone, user.country) : "");
    const handleUpdated = (u: NonNullable<User>) => (onUserUpdated ?? onAuth)(u);
    const menuRowCls =
      "flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-[#DCE9E6] bg-white px-4 py-3 text-left shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E4F53]";
    if (section === "profile") {
      // ---- Profile section (its own view inside Account) ----
      // ONLY here: change profile photo, change store logo (sellers)
      // and change password. Back returns to the Account menu.
      return (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <button
            type="button"
            onClick={() => setSection("menu")}
            aria-label={t("acc.back")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]"
          >
            <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t("acc.back")}
          </button>
          <div className="mt-4 flex items-center gap-3">
            <SellerMediaImage
              sellerId={user.id}
              kind="photo"
              hasFile={user.hasPhotoFile}
              fallbackText={user.name}
              className={`h-16 w-16 shrink-0 rounded-full text-2xl ring-4 ${myTheme.ring}`}
            />
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-extrabold leading-tight text-[var(--text)]">
                {t("acc.profile")}
              </h2>
              <p className="truncate text-sm font-semibold text-[var(--text)]">
                {user.name}
                <VerifiedNamePill user={user} />
                {user.role === "seller" && user.storeName ? ` · ${user.storeName}` : ""}
                {myTheme.paid && <span className="ml-2 align-middle"><PlanBadge planId={myPlan?.planId} bonusPct={myPlan?.commissionBonusPct} /></span>}
              </p>
              <p className="truncate text-sm text-[var(--dim)]">
                <span className="capitalize">{user.role}</span> {t("acc.accountWord")}{loginId ? ` · ${loginId}` : ""}
              </p>
              <p className="text-sm text-[var(--dim)]">
                {t("acc.country")}: {user.country ?? t("acc.notSet")}
              </p>
            </div>
          </div>
          {user.role !== "admin" && (
            <SellerMediaEditor user={user} onUpdated={handleUpdated} />
          )}
          <ChangeMyPasswordPanel userId={user.id} onDone={() => onAuth({ ...user, mustChangePassword: false })} />
        </div>
      );
    }
    if (section === "preferences") {
      // ---- Language & Currency section (moved here from the header) ----
      return (
        <div>
          <button
            type="button"
            onClick={() => setSection("menu")}
            aria-label={t("acc.back")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]"
          >
            <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t("acc.back")}
          </button>
          <div className="mt-3">
            <PrefsCard
              lang={lang}
              currency={currency}
              enabledLangs={enabledLangs}
              enabledCurrencies={enabledCurrencies}
              onLangChange={onLangChange}
              onCurrencyChange={onCurrencyChange}
            />
          </div>
        </div>
      );
    }
    // ---- Seller intro animation: shown on every Become a Seller
    // click before the form — a short, professional encouragement
    // (storefront + rising sales + floating coins), then the form
    // opens via Continue or automatically. Maybe later drops back
    // to the account menu.
    if (showConvertIntro && user.role === "buyer") {
      return (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={t("conv.introTitle")}>
          <div className="sell-anim-pop w-full max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-2xl">
            <div className="relative mx-auto h-36 w-full max-w-xs" aria-hidden>
              <svg viewBox="0 0 240 140" className="h-full w-full text-[var(--text)]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="28" y="50" width="114" height="12" rx="6" fill="currentColor" stroke="none" className="text-[var(--gold)]" />
                <rect x="34" y="62" width="102" height="63" rx="6" />
                <rect x="48" y="76" width="26" height="22" rx="2" />
                <rect x="88" y="76" width="26" height="49" rx="2" />
                <g className="text-[var(--gold)]">
                  <rect x="160" y="95" width="12" height="30" rx="2" fill="currentColor" stroke="none" className="sell-bar" style={{ animationDelay: "0.1s" }} />
                  <rect x="178" y="80" width="12" height="45" rx="2" fill="currentColor" stroke="none" className="sell-bar" style={{ animationDelay: "0.3s" }} />
                  <rect x="196" y="60" width="12" height="65" rx="2" fill="currentColor" stroke="none" className="sell-bar" style={{ animationDelay: "0.5s" }} />
                  <path d="M158 88 178 66 190 76 212 42" />
                  <path d="M204 42h8v8" />
                </g>
              </svg>
              <span className="sell-coin absolute left-[16%] top-[10%] flex h-8 w-8 items-center justify-center rounded-full bg-[var(--gold)] text-sm font-extrabold text-white" style={{ animationDelay: "0s" }}>S</span>
              <span className="sell-coin absolute left-[38%] top-[2%] flex h-6 w-6 items-center justify-center rounded-full bg-[var(--gold)] text-xs font-extrabold text-white" style={{ animationDelay: "0.7s" }}>S</span>
              <span className="sell-coin absolute right-[14%] top-[16%] flex h-7 w-7 items-center justify-center rounded-full bg-[var(--gold)] text-xs font-extrabold text-white" style={{ animationDelay: "1.2s" }}>S</span>
              <svg viewBox="0 0 24 24" className="sell-spark absolute right-[28%] top-[26%] h-4 w-4 text-[var(--gold)]" fill="currentColor" style={{ animationDelay: "0.4s" }}><path d="M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4L12 2Z" /></svg>
              <svg viewBox="0 0 24 24" className="sell-spark absolute left-[30%] top-[22%] h-3 w-3 text-[var(--gold)]" fill="currentColor" style={{ animationDelay: "1s" }}><path d="M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4L12 2Z" /></svg>
            </div>
            <h3 className="mt-2 font-display text-2xl font-extrabold text-[var(--text)]">{t("conv.introTitle")}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("conv.introSub")}</p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"><div className="sell-progress h-full rounded-full bg-[var(--gold)]" /></div>
            <p className="mt-1.5 text-xs text-[var(--dim)]">{t("conv.auto")}</p>
            <button type="button" onClick={() => { setShowConvertIntro(false); setShowConvertForm(true); }} className={primaryBtn + " mt-3 w-full justify-center px-4 py-2.5"}>{t("conv.continue")} →</button>
            <button type="button" onClick={() => setShowConvertIntro(false)} className="mt-2 w-full py-1.5 text-sm font-semibold text-[var(--dim)]">{t("conv.later")}</button>
          </div>
        </div>
      );
    }
    // ---- Buyer → seller shift: the seller application form, opened
    // from any Become a Seller entry (drawer / topnav / homepage /
    // Account menu). The buyer sees only the REMAINING info — their
    // account details are already on file. Back returns to the menu.
    if (showConvertForm && user.role === "buyer") {
      return (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <button
            type="button"
            onClick={() => setShowConvertForm(false)}
            aria-label={t("acc.back")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]"
          >
            <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t("acc.back")}
          </button>
          <div className="mt-4">
            <SellerApplicationForm
              convertUser={user}
              onDone={(u) => {
                if (u) onUserUpdated?.(u);
                onGoSeller();
              }}
            />
          </div>
        </div>
      );
    }
    // ---- Account menu: profile summary header + tidy option rows ----
    // No upload blocks or forms are dumped here — editing lives inside
    // the Profile section above.
    return (
      <div>
        <div className={`overflow-hidden rounded-3xl border-2 ${myTheme.border} ${myTheme.soft} p-5 shadow-sm sm:p-6`}>
          <div className="flex items-center gap-4">
            {user.hasPhotoFile ? (
              <SellerMediaImage
                sellerId={user.id}
                kind="photo"
                hasFile={user.hasPhotoFile}
                fallbackText={user.name}
                className={`h-16 w-16 shrink-0 rounded-full text-2xl ring-4 ${myTheme.ring} sm:h-20 sm:w-20`}
              />
            ) : (
              <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#0E4F53] font-display text-3xl font-extrabold text-white ring-4 ring-white sm:h-20 sm:w-20">
                {(user.name ?? "?").trim().charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-extrabold leading-tight text-[#0E4F53]">
                {t("menu.myAccount")}
              </h2>
              <p className="mt-1 text-sm font-semibold text-[#3D6B68]">
                <span className="capitalize">{user.role}</span> {t("acc.accountWord")}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-[#0E4F53]">
                <span className="truncate">{user.name}</span>
                <VerifiedNamePill user={user} />
                {myTheme.paid && <PlanBadge planId={myPlan?.planId} bonusPct={myPlan?.commissionBonusPct} />}
              </p>
              {myTheme.paid && myPlan?.expiresAt && <p className={`mt-1 text-xs font-bold ${myTheme.text}`}>{t("plan.expires").replace("{date}", new Date(myPlan.expiresAt).toLocaleDateString())} · {Math.max(0, Math.ceil((new Date(myPlan.expiresAt).getTime() - Date.now()) / 86400000))} days left</p>}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-[var(--dim)]">
          <span>{t("acc.loginId")}: {loginId}</span>
          {user.role === "seller" && user.storeName && (
            <span className="flex items-center gap-1">{aStore} <span className="min-w-0 truncate">{user.storeName}</span></span>
          )}
          {user.country && (
            <span className="flex items-center gap-1">{aGlobe} {user.country}</span>
          )}
        </div>
        <VerificationBanner user={user} />
        <nav
          aria-label={t("acc.profile")}
          className="mt-4 flex flex-col gap-3"
        >
          <button
            type="button"
            onClick={() => setSection("profile")}
            aria-label={t("acc.profile")}
            className={menuRowCls}
          >
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#0E4F53]">{aIdCard}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[17px] font-bold text-[#0E4F53]">
                {t("acc.profile")}
              </span>
              <span className="block truncate text-[13px] text-[#5F7370]">
                {user.role === "seller"
                  ? t("acc.profileSubSeller")
                  : user.role === "admin"
                    ? t("acc.profileSubAdmin")
                    : t("acc.profileSubBuyer")}
              </span>
            </span>
            <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
          </button>
          <button
            type="button"
            onClick={() => setSection("preferences")}
            aria-label={t("pref.title")}
            className={menuRowCls}
          >
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#0E4F53]">{aGlobe}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[17px] font-bold text-[#0E4F53]">
                {t("pref.title")}
              </span>
              <span className="block truncate text-[13px] text-[#5F7370]">
                {t("pref.sub")}
              </span>
            </span>
            <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
          </button>
          {user.role === "seller" && (
            <button
              type="button"
              onClick={onGoSeller}
              aria-label={t("acc.sellerDash")}
              className={menuRowCls}
            >
              <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#0E4F53]">{aStore}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-display text-[17px] font-bold text-[#0E4F53]">
                  {t("acc.sellerDash")}
                </span>
              </span>
              <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
            </button>
          )}
          {user.role === "buyer" && (
            <button
              type="button"
              onClick={() => setShowConvertIntro(true)}
              aria-label={t("menu.becomeSeller")}
              className={menuRowCls}
            >
              <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#0E4F53]">{aStore}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-display text-[17px] font-bold text-[#0E4F53]">
                  {t("menu.becomeSeller")}
                </span>
                <span className="block truncate text-[13px] text-[#5F7370]">
                  {t("menu.becomeSellerSub")}
                </span>
              </span>
              <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
            </button>
          )}
          {user.role === "admin" && (
            <button
              type="button"
              onClick={onGoAdmin}
              aria-label={t("acc.adminPanel")}
              className={menuRowCls}
            >
              <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#0E4F53]">{aGear}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-display text-[17px] font-bold text-[#0E4F53]">
                  {t("acc.adminPanel")}
                </span>
              </span>
              <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            aria-label={t("acc.signOut")}
            className={menuRowCls}
          >
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E2F1EE] text-[#D64545]">{aLogout}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[17px] font-bold text-[#D64545]">
                {t("acc.signOut")}
              </span>
            </span>
            <span aria-hidden className="shrink-0 text-xl text-[#94A8A4] rtl:-scale-x-100">›</span>
          </button>
        </nav>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      {/* Sign-in first: guests land on the sign-in form only. The
          register page opens from the link under the form, and a
          completed registration returns here with a notice. */}
      <div className="flex flex-col items-center text-center">
        {headerLogoUrl ? (
          <img src={headerLogoUrl} alt="" className="h-16 w-16 rounded-2xl object-contain shadow-md" />
        ) : (
          <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#111827] font-display text-3xl font-extrabold text-white shadow-md">
            S<span className="text-[var(--gold)]">.</span>
          </span>
        )}
        <p className="mt-3 font-display text-[26px] font-extrabold leading-tight tracking-tight text-[var(--text)]">
          {storeName}<span className="text-[var(--gold)]">.</span>
        </p>
        <p className="mt-1 text-sm font-medium text-[var(--dim)]">{t("header.tagline")}</p>
      </div>
      {externalError && (
        <p role="alert" className="mt-4 rounded-xl bg-[var(--danger-bg)] px-4 py-3 text-sm font-semibold text-[var(--danger-text-700)]">
          {externalError}
        </p>
      )}
      {authNote && (
        <p role="status" className="mt-4 rounded-xl bg-[var(--success-bg)] px-4 py-3 text-sm font-semibold text-[var(--success-text)]">
          {authNote}
        </p>
      )}

      {mode !== "admin" && !(mode === "register" && role === "seller") && (
        <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Continue with Gmail or mobile number">
          <button
            type="button"
            aria-label="Continue with Gmail"
            aria-pressed={method === "gmail"}
            onClick={() => { setMethod("gmail"); setAuthTouched(false); setError(null); }}
            className={`flex items-center justify-center gap-2 rounded-full border px-3 py-3 text-sm font-bold ${method === "gmail" ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}
          >
            {aMail} {t("auth.withGmail")}
          </button>
          <button
            type="button"
            aria-label="Continue with Mobile Number"
            aria-pressed={method === "mobile"}
            onClick={() => { setMethod("mobile"); setAuthTouched(false); setError(null); }}
            className={`flex items-center justify-center gap-2 rounded-full border px-3 py-3 text-sm font-bold ${method === "mobile" ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}
          >
            {aPhone} {t("auth.withMobile")}
          </button>
        </div>
      )}

      {googleEnabled && mode !== "admin" && !(mode === "register" && role === "seller") && (
        <>
          <button
            type="button"
            onClick={() => { window.location.href = `${API_URL}/auth/google/start`; }}
            className="mt-4 flex w-full items-center justify-center gap-3 rounded-full border border-[var(--border)] bg-white px-4 py-3 text-sm font-bold text-[#1f1f1f] shadow-sm transition-colors hover:bg-gray-50"
          >
            {GoogleGIcon} Continue with Google
          </button>
          <div className="mt-4 flex items-center gap-3" aria-hidden>
            <span className="h-px flex-1 bg-[var(--border)]" />
            <span className="text-xs font-bold text-[var(--dim)]">OR</span>
            <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
        </>
      )}
      {mode === "register" && (
        <div className="mt-4 flex gap-2" role="group" aria-label="Choose account type">
          <Chip active={role === "buyer"} onClick={() => setRole("buyer")} label="Register as buyer">
            {t("acc.buyer")}
          </Chip>
          <Chip active={role === "seller"} onClick={() => setRole("seller")} label="Apply as seller">
            {t("acc.seller")}
          </Chip>
        </div>
      )}

      {mode === "register" && role === "seller" ? (
        <div className="mt-4">
          <SellerApplicationForm
            onDone={() => {
              setAuthNote(t("acc.sellerAppliedOk"));
              setMode("login");
            }}
          />
        </div>
      ) : (
        <form
          className="mt-4 flex flex-col gap-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_8px_30px_rgba(15,23,42,0.08)]"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            setAuthTouched(true);
            if (authErrors().length > 0) return;
            if (mode === "login") login.mutate();
            else if (mode === "register") register.mutate();
            else createAdmin.mutate();
          }}
        >
          <div aria-hidden className="-mx-5 -mt-5 mb-1 h-1.5 bg-gradient-to-r from-[var(--accent)] via-[var(--gold)] to-[var(--accent)]" />
          <h2 className="font-display text-xl font-bold text-[var(--text)]">
            {mode === "login"
              ? t("acc.welcome")
              : mode === "register"
                ? t("acc.createBuyer")
                : t("acc.adminTitle")}
          </h2>
          {mode !== "admin" && (
            <p className="text-sm text-[var(--dim)]">
              {mode === "login"
                ? method === "gmail"
                  ? t("auth.loginHintGmail")
                  : t("auth.loginHintMobile")
                : method === "gmail"
                  ? t("auth.registerHintGmail")
                  : t("auth.registerHintMobile")}
            </p>
          )}
          {authTouched && shownAuthErrors.length > 0 && (
            <ValidationSummary
              sectionLabel={mode === "login" ? t("acc.signIn") : t("acc.register")}
              items={shownAuthErrors.map((e) => ({ label: e.label, msg: e.msg }))}
            />
          )}
          {mode === "register" && (
            <Field label={t("acc.country")}>
              <select value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={errInputCls(!!authErrFor("country"))} aria-label="Your country">
                <option value="">{t("acc.countryPh")}</option>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <FieldError msg={authErrFor("country")} />
            </Field>
          )}
          {mode !== "login" && (
            <Field label={t("acc.name")}>
              <input autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={errInputCls(!!authErrFor("name"))} aria-label="Your name" />
              <FieldError msg={authErrFor("name")} />
            </Field>
          )}
          {mode === "admin" ? (
            <Field label={t("acc.email")}>
              <input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!authErrFor("email"))} aria-label="Email address" />
              <FieldError msg={authErrFor("email")} />
            </Field>
          ) : mode === "login" ? (
            method === "gmail" ? (
              <Field label={t("auth.identifierGmail")}>
                <input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!authErrFor("email"))} aria-label="Gmail or email address" />
                <FieldError msg={authErrFor("email")} />
              </Field>
            ) : (
              <Field label={t("auth.identifierMobile")}>
                <input inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="98XXX XXXXX / 03XX XXXXXXX" className={errInputCls(!!authErrFor("phone"))} aria-label="Mobile number" />
                <FieldError msg={authErrFor("phone")} />
              </Field>
            )
          ) : method === "gmail" ? (
            <>
              <Field label={t("auth.identifierGmail")}>
                <input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!authErrFor("email"))} aria-label="Gmail or email address" />
                <FieldError msg={authErrFor("email")} />
              </Field>
              <Field label={t("acc.mobileOpt")}>
                <span className="flex gap-1.5"><span aria-hidden className="flex shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm font-bold text-[var(--text)]">{clientPhoneSpec(form.country) ? `+${clientPhoneSpec(form.country)!.dial}` : "+—"}</span><input autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" placeholder={phonePlaceholder(form.country)} className={`${errInputCls(!!authErrFor("phone"))} min-w-0 flex-1`} aria-label="Mobile number optional" /></span>
                <FieldError msg={authErrFor("phone")} />
              </Field>
            </>
          ) : (
            <>
              <Field label={t("acc.mobileReq")}>
                <span className="flex gap-1.5"><span aria-hidden className="flex shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm font-bold text-[var(--text)]">{clientPhoneSpec(form.country) ? `+${clientPhoneSpec(form.country)!.dial}` : "+—"}</span><input autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" placeholder={phonePlaceholder(form.country)} className={`${errInputCls(!!authErrFor("phone"))} min-w-0 flex-1`} aria-label="Mobile number" /></span>
                <FieldError msg={authErrFor("phone")} />
              </Field>
              <Field label={t("acc.emailOpt")}>
                <input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!authErrFor("email"))} aria-label="Gmail or email optional" />
                <FieldError msg={authErrFor("email")} />
              </Field>
            </>
          )}
          {authTouched && authErrFor("contact") && (
            <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">
              {aWarn} {authErrFor("contact")}
            </p>
          )}
          <Field label={t("acc.password")}>
            <span className="flex gap-1"><input type={showAuthPw ? "text" : "password"} autoComplete={mode === "login" || mode === "admin" ? "current-password" : "new-password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={`${errInputCls(!!authErrFor("password"))} min-w-0 flex-1`} aria-label="Password" /><button type="button" aria-label="Show or hide password" onClick={() => setShowAuthPw(!showAuthPw)} className="shrink-0 rounded-lg border border-[var(--border)] px-2.5">{showAuthPw ? aEyeOff : aEye}</button></span>
            <FieldError msg={authErrFor("password")} />
          </Field>
          {mode === "login" && (
            <div className="-mt-1">
              <button type="button" onClick={() => { setShowForgot(!showForgot); setForgotSent(false); setForgotErr(null); }} aria-expanded={showForgot} className="text-sm font-bold text-[var(--accent)] underline underline-offset-2">{showForgot ? t("fp.backToLogin") : t("fp.link")}</button>
              {showForgot && (
                <div className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
                  <p className="font-display text-sm font-bold text-[var(--text)]">{t("fp.title")}</p>
                  <p className="mt-1 text-xs leading-snug text-[var(--dim)]">{t("fp.sub")}</p>
                  {forgotSent ? (
                    <>
                      <p role="status" className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {t("fp.neutral")}</p>
                      <p className="mt-2 text-sm font-semibold text-[var(--text)]">{t("fp.sentToService")}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {onGoSupport && <button type="button" onClick={onGoSupport} className={primaryBtn + " px-3 py-2 text-[13px]"}>{t("fp.openLiveChat")}</button>}
                        <button type="button" onClick={() => setShowForgot(false)} className={ghostBtn + " px-3 py-2 text-[13px]"}>{t("fp.backToLogin")}</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-2">
                        <Field label={t("fp.identifier")}>
                          <input autoComplete="username" value={forgotId} onChange={(e) => setForgotId(e.target.value)} placeholder="name@gmail.com / mobile number" className={inputCls} aria-label="Gmail or mobile number for password reset" />
                        </Field>
                        {forgotErr && <p role="alert" className="mt-1 flex items-center gap-1 text-xs font-semibold text-rose-600">{aWarn} {forgotErr}</p>}
                      </div>
                      <div className="mt-2">
                        <Field label={t("fp.storeName")}>
                          <input value={forgotStore} onChange={(e) => setForgotStore(e.target.value)} className={inputCls} aria-label="Store name for password reset, sellers only" />
                        </Field>
                        <p className="mt-1 text-[11px] leading-snug text-[var(--dim)]">{t("fp.storeHelp")}</p>
                      </div>
                      <div className="mt-2">
                        <Field label={t("fp.newPw")}>
                          <input type="password" autoComplete="new-password" value={forgotNewPw} onChange={(e) => setForgotNewPw(e.target.value)} className={inputCls} aria-label="New password for password reset" />
                        </Field>
                      </div>
                      <div className="mt-2">
                        <Field label={t("fp.confirmPw")}>
                          <input type="password" autoComplete="new-password" value={forgotNewPw2} onChange={(e) => setForgotNewPw2(e.target.value)} className={inputCls} aria-label="Confirm new password for password reset" />
                        </Field>
                        <p className="mt-1 text-[11px] leading-snug text-[var(--dim)]">{t("fp.afterApproval")}</p>
                      </div>
                      <button type="button" disabled={forgotMut.isPending} onClick={() => { const v = forgotId.trim(); const okId = v.includes("@") ? isEmailOk(v) : phoneValidForCountry(v, null); if (!okId) { setForgotErr(t("fp.identifierMissing")); return; } if (!forgotNewPw || forgotNewPw.length < 8) { setForgotErr(t("fp.pwShort")); return; } if (forgotNewPw !== forgotNewPw2) { setForgotErr(t("fp.pwMismatch")); return; } setForgotErr(null); forgotMut.mutate(); }} className={primaryBtn + " mt-2 w-full py-2 text-[13px]"}>{t("fp.submit")}</button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          {mode === "admin" && (
            <p className="text-xs text-[var(--dim)]">{t("acc.adminNote")}</p>
          )}
          {error && <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">{error}</p>}
          <button
            type="submit"
            disabled={login.isPending || register.isPending || createAdmin.isPending}
            className={primaryBtn + " w-full shadow-md"}
          >
            {mode === "login"
              ? t("acc.signIn")
              : mode === "register"
                ? t("acc.register")
                : t("acc.createAdminBtn")}
          </button>
        </form>
      )}
      {mode === "login" && (
        <p className="mt-4 text-center text-sm text-[var(--dim)]">
          {t("acc.noAccount")}{" "}
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setAuthTouched(false);
              setError(null);
              setAuthNote(null);
            }}
            className="font-bold text-[var(--accent)] underline underline-offset-2"
          >
            {t("acc.register")}
          </button>
        </p>
      )}
      {mode === "register" && (
        <p className="mt-4 text-center text-sm text-[var(--dim)]">
          {t("acc.haveAccount")}{" "}
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setAuthTouched(false);
              setError(null);
              setAuthNote(null);
            }}
            className="font-bold text-[var(--accent)] underline underline-offset-2"
          >
            {t("acc.signIn")}
          </button>
        </p>
      )}
      {mode === "admin" && (
        <p className="mt-4 text-center text-sm text-[var(--dim)]">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setAuthTouched(false);
              setError(null);
            }}
            className="font-bold text-[var(--accent)] underline underline-offset-2"
          >
            {t("acc.signIn")}
          </button>
        </p>
      )}
      {mode === "login" && hasAdmin.data && !hasAdmin.data.hasAdmin && (
        <p className="mt-2 text-center text-xs">
          <button
            type="button"
            onClick={() => {
              setMode("admin");
              setAuthTouched(false);
              setError(null);
            }}
            className="font-bold text-[var(--dim)] underline underline-offset-2"
          >
            {t("acc.createAdmin")}
          </button>
        </p>
      )}
    </div>
  );
}

/* ------------------------- Deposit address card --------------------------- */

// The store's USDT deposit destination, exactly as saved by the Admin in
// settings. The QR code is generated here, in-app, from the address
// string itself (qrcode.react) — it always encodes exactly the address
// shown under it, and updates the moment the saved address changes.
// With no address saved yet it shows the setup note instead of a QR.
function DepositAddressCard({ address, network, embedded }: { address: string; network: string; embedded?: boolean }) {
  const { t } = useUi();
  const [copied, setCopied] = useState(false);
  const addr = address.trim();
  const net = network.trim() || "BEP20 (BNB Smart Chain)";
  useEffect(() => { setCopied(false); }, [addr]);
  const copyAddress = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(addr);
      ok = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = addr;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch { ok = false; }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };
  return (
    <div className={embedded ? "rounded-xl bg-[var(--surface-alt)] p-3.5" : "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm sm:p-5"}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className={`font-display font-extrabold text-[var(--text)] ${embedded ? "text-base" : "text-xl"}`}>{t("dep.title")}</h4>
        <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent-ink)]">USDT — {net}</span>
      </div>
      {addr ? (
        <>
          <div className="mt-3 flex items-start gap-3">
            <div className="shrink-0 rounded-xl bg-white p-2.5 shadow-sm">
              <QRCodeSVG value={addr} size={embedded ? 108 : 176} bgColor="#FFFFFF" fgColor="#111827" level="M" marginSize={2} aria-label="USDT deposit address QR code" />
            </div>
            <div className="min-w-0 flex-1 self-stretch">
              <p role="alert" className="rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-[13px] font-semibold leading-snug text-[var(--text)]">
                {t("dep.sendOnly").replace("{network}", net)}
              </p>
              <p className="mt-2 break-all rounded-lg bg-[var(--surface)] px-3 py-2 font-mono text-[13px] font-semibold text-[var(--text)]" aria-label="USDT deposit address">
                {addr}
              </p>
              <button type="button" onClick={copyAddress} aria-label="Copy USDT deposit address" className={(copied ? "rounded-full bg-emerald-600 px-4 py-2 font-display text-sm font-bold text-white" : primaryBtn + " rounded-full! px-4 py-2 text-sm") + " mt-2"}>
                {copied ? t("dep.copied") : `⧉ ${t("dep.copy")}`}
              </button>
            </div>
          </div>
        </>
      ) : (
        <p role="status" className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm font-semibold text-[var(--text)]">
          {t("dep.setup")}
        </p>
      )}
    </div>
  );
}

/* ------------------------------- Wallet ---------------------------------- */

function WalletPanel({ user, compact, onGoSupport, initialDeposit, onInitialDepositUsed }: { user: NonNullable<User>; compact?: boolean; onGoSupport?: () => void; initialDeposit?: { amountInr: number; note: string } | null; onInitialDepositUsed?: () => void }) {
  const { t, fmt, fmtExact, currency } = useUi();
  const queryClient = useQueryClient();
  const wallet = useQuery({
    queryKey: ["wallet", user.id],
    queryFn: () => api.getWallet({ sellerId: user.id }),
  });
  // Deposit destination + ON/OFF switch, saved by the Admin in settings.
  // Always re-read on opening the Wallet: the Deposit ON/OFF state is
  // money-relevant and must never be a stale cached copy.
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}), refetchOnMount: "always" });
  const depositsOn = settingsQ.data?.depositsEnabled ?? true;
  // Payment Methods ON/OFF (Admin → Settings → Payment Methods): an OFF
  // method is hidden from both pickers below; the effective method
  // falls back to the first method still ON. All three OFF → the forms
  // are replaced by a written "currently unavailable" note.
  const pmUpi = settingsQ.data?.paymentUpiEnabled ?? true;
  const pmBank = settingsQ.data?.paymentBankEnabled ?? true;
  const pmUsdt = settingsQ.data?.paymentUsdtEnabled ?? true;
  // USDT first (opens by default), then Bank, then UPI.
  const depMethods = [pmUsdt ? "USDT (Crypto)" : null, pmBank ? "Bank Transfer" : null, pmUpi ? "UPI" : null].filter(Boolean) as Array<"UPI" | "Bank Transfer" | "USDT (Crypto)">;
  const wdMethods = [pmUsdt ? "USDT (Crypto)" : null, pmBank ? "Bank Account" : null, pmUpi ? "UPI" : null].filter(Boolean) as Array<"UPI" | "Bank Account" | "USDT (Crypto)">;
  const [tab, setTab] = useState<"deposit" | "withdraw" | "records">("deposit");
  // Arriving from a short-balance Deposit button (deliver order / buy
  // plan): the deposit amount is prefilled with the exact shortfall,
  // rounded UP in display currency so it never lands a rupee short,
  // and the note says what the deposit is for. Consumed once.
  const [dep, setDep] = useState(() => ({
    amount: initialDeposit ? (currency === "INR" ? String(initialDeposit.amountInr) : (Math.ceil((initialDeposit.amountInr / USD_RATE) * 100) / 100).toFixed(2)) : "",
    method: "USDT (Crypto)" as "UPI" | "Bank Transfer" | "USDT (Crypto)",
    reference: "",
    note: initialDeposit?.note ?? "",
  }));
  useEffect(() => {
    if (initialDeposit) onInitialDepositUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const depMethod = depMethods.includes(dep.method) ? dep.method : depMethods[0];
  // Optional payment screenshot for the deposit request: the seller can
  // attach one INSTEAD of typing the Transaction Hash (or as well).
  const [depShot, setDepShot] = useState<ChatAttachmentData | null>(null);
  const [depShotErr, setDepShotErr] = useState<string | null>(null);
  async function pickDepositScreenshot(f: File | null) {
    setDepShotErr(null);
    if (!f) return;
    const r = await readDepositScreenshot(f);
    if (!r.ok) { setDepShotErr(r.error); return; }
    setDepShot(r.att);
  }
  const [wd, setWd] = useState({
    amount: "",
    method: "USDT (Crypto)" as "UPI" | "Bank Account" | "USDT (Crypto)",
    upiId: "",
    accountHolder: "",
    accountNumber: "",
    ifsc: "",
    bankName: "",
    usdtAddress: "",
    note: "",
  });
  const wdMethod = wdMethods.includes(wd.method) ? wd.method : wdMethods[0];
  // Prefill the saved USDT withdrawal address (last one used) so the
  // seller does not have to paste it again every time.
  useEffect(() => {
    const saved = (wallet.data as any)?.savedUsdtAddress as string | undefined;
    if (saved) setWd((prev) => (prev.usdtAddress ? prev : { ...prev, usdtAddress: saved }));
  }, [wallet.data]);
  const [addrEditing, setAddrEditing] = useState(false);
  const [addrDraft, setAddrDraft] = useState("");
  const [addrMsg, setAddrMsg] = useState<string | null>(null);
  const saveAddr = useMutation({ mutationFn: (a: string) => api.saveWithdrawAddress({ sellerId: user.id, usdtAddress: a }), onSuccess: (r) => { if (!r.ok) { setErr(r.error ?? "Address could not be saved."); return; } setWd((prev) => ({ ...prev, usdtAddress: r.savedUsdtAddress })); setAddrEditing(false); setAddrMsg("✓ Withdraw address saved."); window.setTimeout(() => setAddrMsg(null), 4000); queryClient.invalidateQueries({ queryKey: ["wallet"] }); }, onError: (e) => setErr(String(e)) });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [recFilter, setRecFilter] = useState<"all" | "completed" | "pending" | "deposits" | "withdrawals">("all");
  const [depJustSubmitted, setDepJustSubmitted] = useState(false);
  const [recSearch, setRecSearch] = useState("");

  const deposit = useMutation({
    mutationFn: () =>
      api.requestDeposit({
        sellerId: user.id,
        amountInr: toInr(parseFloat(dep.amount) || 0, currency),
        method: depMethod ?? dep.method,
        reference: dep.reference,
        note: dep.note || undefined,
        screenshot: depShot ?? undefined,
      }),
    onSuccess: () => {
      setDepJustSubmitted(true);
      window.setTimeout(() => setDepJustSubmitted(false), 4000);
      setMsg(t("w.sent"));
      setErr(null);
      setDep({ amount: "", method: "UPI", reference: "", note: "" });
      setDepShot(null);
      setDepShotErr(null);
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
    onError: (e) => setErr(String(e)),
  });
  const withdraw = useMutation({
    mutationFn: () =>
      api.requestWithdraw({
        sellerId: user.id,
        amountInr: toInr(parseFloat(wd.amount) || 0, currency),
        method: wdMethod ?? wd.method,
        upiId: wdMethod === "UPI" ? wd.upiId : undefined,
        accountHolder: wdMethod === "Bank Account" ? wd.accountHolder : undefined,
        accountNumber: wdMethod === "Bank Account" ? wd.accountNumber : undefined,
        ifsc: wdMethod === "Bank Account" ? wd.ifsc : undefined,
        bankName: wdMethod === "Bank Account" ? wd.bankName : undefined,
        usdtAddress: wdMethod === "USDT (Crypto)" ? wd.usdtAddress : undefined,
        note: wd.note || undefined,
      }),
    onSuccess: (r) => {
      if (!r.ok) {
        setErr(r.error ?? "Withdrawal failed.");
        return;
      }
      setMsg(t("w.sent"));
      setErr(null);
      setWd((prev) => ({ amount: "", method: prev.method, upiId: "", accountHolder: "", accountNumber: "", ifsc: "", bankName: "", usdtAddress: prev.usdtAddress, note: "" }));
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
    onError: (e) => setErr(String(e)),
  });

  if (wallet.isPending) {
    return <p className="py-6 text-center text-[var(--dim)]">{t("common.loading")}</p>;
  }
  if (wallet.error || !wallet.data) {
    return <p className="py-6 text-center text-rose-600">{String(wallet.error)}</p>;
  }
  const w = wallet.data;
  const financeView = { availableBalance: w.availableBalance, totalBalance: w.totalBalance, pendingOrderHolds: w.pendingOrderHolds, usedAmount: w.usedAmount, pendingWithdrawal: w.pendingWithdrawal, pendingDeposit: w.pendingDeposit, pendingOrderEarnings: w.pendingOrderEarnings, totalPending: w.totalPending, totalOrderValue: w.totalOrderValue, orderCount: w.orderCount, totalDeposited: w.totalDeposited, totalWithdrawn: w.totalWithdrawn, withdrawals: w.withdrawals, deposits: w.deposits, totalAdminCredit: w.totalAdminCredit, earningsCleared: w.earningsCleared, orders: w.financeOrders, ledger: w.ledger };
  // Compact balance strip figures — the SAME shared computation as
  // FinanceSummary: Pending is only order cost held for Shipment
  // orders, and Total = Available + Pending.
  const stripPending = w.pendingOrderHolds ?? w.totalPending;
  const stripTotal = w.totalBalance ?? w.availableBalance + stripPending;

  return (
    <div>
      {!compact && (
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-ink)]" aria-hidden>{aWallet}</span>
          <h3 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">{t("w.title")}</h3>
        </div>
      )}

      {/* Compact balance strip — Total / Available / Pending, right
          under the heading, so the balance is visible at the very top
          without scrolling. Attractive accent panel: Total prominent
          on the left, Available / Pending as two soft mini-tiles, the
          Total = Available + Pending note underneath. Same figures,
          same shared computation as always. This REPLACES the full
          balance block: the FinanceSummary below the deposit section
          is told hideBalance so the figures never appear twice. */}
      <div className="mt-4 rounded-2xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] p-4 text-[var(--accent-ink)] shadow-md ring-1 ring-[var(--gold)] sm:p-5" role="group" aria-label={t("fin.total")}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--accent-ink)]">{t("fin.total")}</p>
            <p className="mt-1 font-display text-3xl font-extrabold leading-none">{fmtExact(stripTotal)}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:flex sm:gap-6">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-ink-10 text-[var(--accent-ink)]" aria-hidden>{aWallet}</span>
              <span>
                <span className="block text-xs font-semibold text-[var(--accent-ink)]">{t("w.balance")}</span>
                <span className="block font-display text-lg font-extrabold">{fmtExact(w.availableBalance)}</span>
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-ink-10 text-[var(--accent-ink)]" aria-hidden>{aHourglass}</span>
              <span>
                <span className="block text-xs font-semibold text-[var(--accent-ink)]">{t("fin.pendingCard")}</span>
                <span className="block font-display text-lg font-extrabold">{fmtExact(stripPending)}</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Deposit / Withdraw actions and the Deposit Address card come
          next, right under the compact balance strip, so the deposit
          address shows immediately without scrolling. The remaining
          details (totals, requests, money ledger) sit BELOW this
          section. */}
      {/* Wallet sections — Deposit / Withdraw / Records. One section
          at a time: click a tab and only that section shows, so the
          wallet never becomes one long scattered form. */}
      <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-sm" role="group" aria-label="Wallet section">
          <button
            type="button"
            onClick={() => setTab("deposit")}
            aria-pressed={tab === "deposit"}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] sm:gap-2 sm:px-4 sm:text-[15px] ${tab === "deposit" ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
          >
            {aDownload} {t("w.deposit")}
          </button>
          <button
            type="button"
            onClick={() => setTab("withdraw")}
            aria-pressed={tab === "withdraw"}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] sm:gap-2 sm:px-4 sm:text-[15px] ${tab === "withdraw" ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
          >
            {aUpload} {t("w.withdraw")}
          </button>
          <button
            type="button"
            onClick={() => setTab("records")}
            aria-pressed={tab === "records"}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] sm:gap-2 sm:px-4 sm:text-[15px] ${tab === "records" ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
          >
            {aReceipt} {t("w.records")}
          </button>
      </div>

      {tab !== "records" && (
      <div className="mt-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
        <div className="p-4 sm:p-5">
          {msg && (
            <div role="status" className="fixed inset-x-3 bottom-24 z-[80] mx-auto flex max-w-md items-start gap-3 rounded-2xl bg-emerald-600 px-4 py-3.5 text-white shadow-2xl sm:bottom-6">
              <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-base font-bold">✓</span>
              <p className="min-w-0 flex-1 text-sm font-bold leading-snug">{msg}</p>
              <button type="button" aria-label="Dismiss" onClick={() => setMsg(null)} className="shrink-0 px-1 text-lg font-bold leading-none">×</button>
            </div>
          )}
          {err && (
            <div role="alert" className="fixed inset-x-3 bottom-24 z-[80] mx-auto flex max-w-md items-start gap-3 rounded-2xl bg-rose-600 px-4 py-3.5 text-white shadow-2xl sm:bottom-6">
              <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-base font-bold">!</span>
              <p className="min-w-0 flex-1 text-sm font-bold leading-snug">{err}</p>
              <button type="button" aria-label="Dismiss" onClick={() => setErr(null)} className="shrink-0 px-1 text-lg font-bold leading-none">×</button>
            </div>
          )}

          {tab === "deposit" ? (
            settingsQ.isPending ? (
              <p className="py-4 text-center text-sm text-[var(--dim)]">{t("common.loading")}</p>
            ) : !depositsOn || depMethods.length === 0 ? (
              <div role="status">
                <p className="text-sm font-bold text-[var(--text)]">⏸ {!depositsOn ? t("dep.off") : t("pm.depUnavailable")}</p>
                {onGoSupport && (
                  <button type="button" onClick={onGoSupport} className={primaryBtn + " mt-3"}>
                    {t("dep.contact")}
                  </button>
                )}
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setMsg(null);
                  setErr(null);
                  setDepShotErr(null);
                  // Payment proof rule for EVERY method (also enforced
                  // server-side): the Transaction / UTR reference ID OR
                  // a payment screenshot — one of the two is required.
                  if (!dep.reference.trim() && !depShot) {
                    setErr(t("dep.hashOrShotErr"));
                    return;
                  }
                  deposit.mutate();
                }}
              >
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{t("w.method")}</p>
                <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Deposit method">
                  {depMethods.map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={depMethod === m}
                      onClick={() => setDep({ ...dep, method: m })}
                      className={`rounded-full px-4 py-2 text-sm font-bold transition ${depMethod === m ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)]"}`}
                    >
                      {m === "UPI" ? t("w.upi") : m === "Bank Transfer" ? t("w.bankTransfer") : t("dep.usdtMethod")}
                    </button>
                  ))}
                </div>

                <div className="mt-3">
                  {depMethod === "USDT (Crypto)" ? (
                    <DepositAddressCard embedded address={settingsQ.data?.usdtDepositAddress ?? ""} network={settingsQ.data?.depositNetwork ?? "BEP20 (BNB Smart Chain)"} />
                  ) : (
                    <div className="flex flex-col gap-2.5 rounded-xl bg-[var(--surface-alt)] px-3.5 py-3 sm:flex-row sm:items-center">
                      <p className="min-w-0 flex-1 text-sm font-medium leading-relaxed text-[var(--text)]">{(settingsQ.data?.localDepositNote ?? "").trim() ? settingsQ.data!.localDepositNote : t("dep.local")}</p>
                      {onGoSupport && (
                        <button type="button" onClick={onGoSupport} className={ghostBtn + " shrink-0 self-start px-3 py-1.5 text-[13px] sm:self-auto"}>
                          {t("dep.contact")}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {depMethod === "USDT (Crypto)" && (<>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Field label={`${t("w.amount")} (${currency === "INR" ? "₹" : currency === "USD" ? "$" : "₮"})`}>
                    <input required type="number" inputMode="decimal" min={1} step="any" value={dep.amount} onChange={(e) => setDep({ ...dep, amount: e.target.value })} className={inputCls + " font-display text-lg font-bold"} aria-label="Deposit amount" />
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      {[50, 100, 200, 500].map((v) => (
                        <button key={v} type="button" onClick={() => setDep({ ...dep, amount: String(v) })} aria-label={`Deposit amount ${v}`} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${dep.amount === String(v) ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-alt)] text-[var(--dim)] hover:text-[var(--text)]"}`}>
                          {currency === "INR" ? "₹" : currency === "USD" ? "$" : "₮"}{v}
                        </button>
                      ))}
                    </span>
                  </Field>
                  <Field label={depShot ? (depMethod === "USDT (Crypto)" ? t("dep.txnHashOpt") : t("dep.txnRefOpt")) : (depMethod === "USDT (Crypto)" ? t("dep.txnHash") : t("w.txnRef"))}>
                    <input required={!depShot} value={dep.reference} onChange={(e) => setDep({ ...dep, reference: e.target.value })} className={inputCls} aria-label={depMethod === "USDT (Crypto)" ? "Transaction hash" : "Transaction reference ID"} />
                  </Field>
                  <div>
                    <Field label={t("dep.shotLabel")}>
                      <input
                        type="file"
                        accept="image/jpeg,image/png"
                        aria-label="Payment screenshot"
                        onChange={(e) => {
                          pickDepositScreenshot(e.target.files?.[0] ?? null);
                          e.target.value = "";
                        }}
                        className="w-full cursor-pointer rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3 text-sm font-semibold text-[var(--dim)] file:mr-2 file:rounded-full file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-[13px] file:font-bold file:text-[var(--accent-ink)]"
                      />
                    </Field>
                    <p className="mt-1 text-[11px] leading-snug text-[var(--dim)]">{t("dep.shotHint")}</p>
                    {depShot && (
                      <span className="mt-1.5 flex w-fit max-w-full items-center gap-1 rounded-lg bg-[var(--surface-alt)] px-2 py-1 text-xs font-semibold text-[var(--text)]">
                        <span className="truncate">{depShot.fileName} — {t("dep.shotAttached")}</span>
                        <button type="button" aria-label="Remove payment screenshot" onClick={() => setDepShot(null)} className="shrink-0 px-1 font-bold text-rose-600">
                          ✕
                        </button>
                      </span>
                    )}
                    {depShotErr && <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-600">⚠ {depShotErr}</p>}
                  </div>

                </div>

                <div className="mt-4 flex justify-end">
                  <button type="submit" disabled={deposit.isPending || depJustSubmitted} className={(depJustSubmitted ? "rounded-full bg-emerald-600 px-6 py-3 font-display font-bold text-white shadow transition-all duration-300" : primaryBtn + " rounded-full! px-6 py-3 transition-all duration-300") + " w-full sm:w-auto"}>
                    {deposit.isPending ? (
                      <span className="inline-flex items-center gap-2"><span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> Submitting…</span>
                    ) : depJustSubmitted ? "✓ Submitted" : t("w.submitDeposit")}
                  </button>
                </div>
                </>)}
              </form>
            )
          ) : wdMethods.length === 0 ? (
            <div role="status">
              <p className="text-sm font-bold text-[var(--text)]">⏸ {t("pm.wdUnavailable")}</p>
              {onGoSupport && (
                <button type="button" onClick={onGoSupport} className={primaryBtn + " mt-3"}>
                  {t("dep.contact")}
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMsg(null);
                setErr(null);
                if (toInr(parseFloat(wd.amount) || 0, currency) > w.balance) {
                  setErr(t("w.exceeds"));
                  return;
                }
                withdraw.mutate();
              }}
            >
              <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{t("w.method")}</p>
              <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Payout method">
                {wdMethods.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={wdMethod === m}
                    onClick={() => setWd({ ...wd, method: m })}
                    className={`rounded-full px-4 py-2 text-sm font-bold transition ${wdMethod === m ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)]"}`}
                  >
                    {m === "UPI" ? t("w.upi") : m === "Bank Account" ? t("w.bankAccount") : t("dep.usdtMethod")}
                  </button>
                ))}
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label={`${t("w.amount")} (${currency === "INR" ? "₹" : currency === "USD" ? "$" : "₮"})`}>
                  <input required type="number" inputMode="decimal" min={1} step="any" value={wd.amount} onChange={(e) => setWd({ ...wd, amount: e.target.value })} className={inputCls + " font-display text-lg font-bold"} aria-label="Withdrawal amount" />
                </Field>
                {wdMethod === "UPI" && (
                  <Field label={t("w.upiId")}>
                    <input required value={wd.upiId} onChange={(e) => setWd({ ...wd, upiId: e.target.value })} placeholder="name@okhdfcbank" className={inputCls} aria-label="UPI ID" />
                  </Field>
                )}
                {wdMethod === "USDT (Crypto)" && (
                  <div className="rounded-xl border border-[var(--gold)]/60 bg-[var(--surface-alt)] p-2.5 sm:col-span-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">Saved withdraw address (USDT)</p>
                    {addrEditing || !wd.usdtAddress ? (<>
                      <input required value={addrEditing ? addrDraft : wd.usdtAddress} onChange={(e) => { if (addrEditing) setAddrDraft(e.target.value); else setWd({ ...wd, usdtAddress: e.target.value }); }} placeholder="0x…" className={inputCls + " mt-2 font-mono text-xs"} aria-label="USDT wallet address" />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" disabled={saveAddr.isPending} onClick={() => saveAddr.mutate((addrEditing ? addrDraft : wd.usdtAddress).trim())} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{saveAddr.isPending ? "Saving…" : "Save address"}</button>
                        {addrEditing && <button type="button" onClick={() => setAddrEditing(false)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-bold text-[var(--text)]">Cancel</button>}
                      </div>
                    </>) : (<>
                      <div className="mt-1.5"><CopyableValue value={wd.usdtAddress} label="Saved withdraw address" /></div>
                      <button type="button" onClick={() => { setAddrDraft(wd.usdtAddress); setAddrEditing(true); }} className="mt-2 rounded-lg border border-[var(--gold)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--text)]">✎ Change address</button>
                    </>)}
                    {addrMsg && <p className="mt-2 text-sm font-bold text-emerald-600">{addrMsg}</p>}
                  </div>
                )}
                {wdMethod === "Bank Account" && (
                  <>
                    <Field label={t("w.accHolder")}>
                      <input required value={wd.accountHolder} onChange={(e) => setWd({ ...wd, accountHolder: e.target.value })} className={inputCls} aria-label="Account holder name" />
                    </Field>
                    <Field label={t("w.accNumber")}>
                      <input required value={wd.accountNumber} onChange={(e) => setWd({ ...wd, accountNumber: e.target.value })} className={inputCls} aria-label="Account number" />
                    </Field>
                    <Field label={t("w.ifsc")}>
                      <input required value={wd.ifsc} onChange={(e) => setWd({ ...wd, ifsc: e.target.value })} placeholder="HDFC0001234" className={inputCls} aria-label="IFSC code" />
                    </Field>
                    <Field label={t("w.bankName")}>
                      <input required value={wd.bankName} onChange={(e) => setWd({ ...wd, bankName: e.target.value })} className={inputCls} aria-label="Bank name" />
                    </Field>
                  </>
                )}
                <Field label={t("w.note")}>
                  <input value={wd.note} onChange={(e) => setWd({ ...wd, note: e.target.value })} className={inputCls} aria-label="Withdrawal note" />
                </Field>
              </div>

              {wdMethod === "USDT (Crypto)" && (
                <div className="mt-3 flex flex-col gap-2">
                  <p className="rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-xs font-semibold leading-snug text-[var(--text)]">
                    ⚠ {t("w.usdtReceiveNote").replace("{network}", (settingsQ.data?.depositNetwork ?? "").trim() || "BEP20 (BNB Smart Chain)")}
                  </p>
                  {(parseFloat(wd.amount) || 0) > 0 && (
                    <p className="text-sm font-semibold text-[var(--text)]">
                      {t("w.usdtApprox").replace("{amount}", (toInr(parseFloat(wd.amount) || 0, currency) / 83).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}
                    </p>
                  )}
                </div>
              )}

              <div className="mt-4 flex justify-end">
                <button type="submit" disabled={withdraw.isPending} className={primaryBtn + " w-full rounded-full! px-6 py-3 sm:w-auto"}>
                  {withdraw.isPending ? t("common.loading") : t("w.submitWithdraw")}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
      )}

      {tab === "records" && (
      <>
      {/* Remaining finance details (held orders, Total Deposited,
          Total Withdrawn, requests awaiting approval) — below the
          deposit/withdraw address section. hideBalance: Total /
          Available / Pending already show in the compact strip at the
          top, so FinanceSummary must not repeat them here. The Wallet
          is money only: balance, deposit, withdraw and the money
          ledger below. Order history lives in the Seller section's
          Orders area (Pending / Shipment / Completed), never here. */}
      {/* Overview totals (preview cards) — the same figures FinanceSummary
          showed, now as Total Deposited / Total Withdrawn / Awaiting
          approval. FinanceSummary itself is shared with Admin screens
          and stays untouched; only this wallet tab renders its own
          cards from the same financeView. */}
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--gold)]" aria-hidden>{aDownload}</span>
          <p className="mt-2 font-display text-xl font-extrabold text-[var(--accent)]">{fmtExact(financeView.totalDeposited ?? 0)}</p>
          <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{t("w.deposited")}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--gold)]" aria-hidden>{aUpload}</span>
          <p className="mt-2 font-display text-xl font-extrabold text-[var(--accent)]">{fmtExact(financeView.totalWithdrawn ?? 0)}</p>
          <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{t("w.withdrawn")}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--gold)]" aria-hidden>{aCoins}</span>
          <p className="mt-2 font-display text-xl font-extrabold text-emerald-600">{fmtExact(financeView.earningsCleared ?? 0)}</p>
          <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{t("fin.profit")}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--gold)]" aria-hidden>{aHourglass}</span>
          <p className="mt-2 font-display text-base font-extrabold text-[var(--text)]">{t("w.awaitingApproval")}</p>
          <div className="mt-2 flex gap-3">
            <p className="min-w-0 flex-1">
              <span className="block text-[11px] leading-tight text-[var(--dim)]">{t("fin.pendingDeposit")}</span>
              <strong className="font-display text-[var(--text)]">{fmtExact(financeView.pendingDeposit)}</strong>
            </p>
            <p className="min-w-0 flex-1 border-s border-[var(--border)] ps-3">
              <span className="block text-[11px] leading-tight text-[var(--dim)]">{t("fin.pendingWithdraw")}</span>
              <strong className="font-display text-[var(--text)]">{fmtExact(financeView.pendingWithdrawal)}</strong>
            </p>
          </div>
        </div>
      </div>

      {/* Held for orders — only shown when money is actually held. */}
      {(() => {
        const heldOrders = (financeView.orders ?? []).filter((o) => o.pendingAmount > 0);
        if (heldOrders.length === 0) return null;
        return (
          <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
            <p className="flex items-center gap-2 font-display text-base font-extrabold text-[var(--text)]">{aShipBox} {t("fin.heldOrders")}</p>
            <ul className="mt-2 flex flex-col gap-1.5">
              {heldOrders.map((o) => (
                <li key={o.orderId} className="flex flex-wrap items-center gap-2 text-sm">
                  <strong className="text-[var(--text)]">Order #{o.orderId}</strong>
                  <StatusBadge status={o.status} />
                  <span className="ml-auto font-display font-bold text-[var(--text)]">{t("fin.heldAmount")}: {fmtExact(o.pendingAmount)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })()}

      {/* Records — one tidy card: counts on top, filter pills +
          search, then clean transaction rows. Nothing scattered. */}
      {(() => {
        const isDone = (s: string) => s === "completed" || s === "paid" || s === "approved";
        const recCompleted = w.ledger.filter((e) => isDone(e.status)).length;
        const recPending = w.ledger.filter((e) => e.status === "pending").length;
        const recDeposits = w.ledger.filter((e) => e.kind === "deposit").length;
        const recWithdrawals = w.ledger.filter((e) => e.kind === "withdraw" || e.kind === "withdraw_paid" || e.kind === "admin_withdraw").length;
        const q = recSearch.trim().toLowerCase();
        const visible = w.ledger.filter((e) => {
          if (recFilter === "completed" && !isDone(e.status)) return false;
          if (recFilter === "pending" && e.status !== "pending") return false;
          if (recFilter === "deposits" && e.kind !== "deposit") return false;
          if (recFilter === "withdrawals" && !(e.kind === "withdraw" || e.kind === "withdraw_paid" || e.kind === "admin_withdraw")) return false;
          if (q && !`${kindLabel(e.kind)} ${e.method} ${e.reference} ${e.note} ${e.status}`.toLowerCase().includes(q)) return false;
          return true;
        });
        const recPills = [
          { id: "all" as const, label: t("w.recAll"), count: w.ledger.length },
          { id: "completed" as const, label: t("w.recCompleted"), count: recCompleted },
          { id: "pending" as const, label: t("w.recPending"), count: recPending },
          { id: "deposits" as const, label: t("w.recDeposits"), count: recDeposits },
          { id: "withdrawals" as const, label: t("w.recWithdrawals"), count: recWithdrawals },
        ];
        return (
          <div className="mt-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
            <div className="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-5">
              <h4 className="font-display text-lg font-extrabold text-[var(--text)]">{t("w.records")}</h4>
              <input
                value={recSearch}
                onChange={(e) => setRecSearch(e.target.value)}
                placeholder={t("w.recSearchPh")}
                aria-label={t("w.recSearchPh")}
                className={inputCls + " ml-auto w-full rounded-full! px-4! py-2! text-sm sm:w-56"}
              />
            </div>

            <div className="flex flex-wrap gap-1.5 px-4 pt-3 sm:px-5" role="group" aria-label={t("w.records")}>
              {recPills.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={recFilter === p.id}
                  onClick={() => setRecFilter(p.id)}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${recFilter === p.id ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:bg-[var(--surface-alt)] hover:text-[var(--text)]"}`}
                >
                  {p.label} <span className={recFilter === p.id ? "opacity-80" : "text-[var(--dim)]"}>{p.count}</span>
                </button>
              ))}
            </div>

            <div className="mt-2 px-2 pb-2 sm:px-3">
              {w.ledger.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-[var(--dim)]">{t("w.noHistory")}</p>
              ) : visible.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-[var(--dim)]">{t("w.recNoMatch")}</p>
              ) : (
                <ul className="flex flex-col">
                  {visible.map((e) => {
                    const credit = e.direction !== "debit";
                    const noSign = e.kind === "balance_correction" || e.kind === "order_payment_released";
                    return (
                      <li key={e.id} className="flex items-center gap-3 border-b border-[var(--border)] px-2 py-3 last:border-b-0">
                        <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base ${credit ? "bg-emerald-50" : "bg-rose-50"}`}>
                          {e.kind === "deposit" ? "⬇️" : e.kind === "withdraw" || e.kind === "withdraw_paid" ? "⬆️" : e.kind === "admin_withdraw" ? "🏦" : e.kind === "order_payment_held" || e.kind === "order_payment_released" ? "🧾" : e.kind === "order_completed" ? "✅" : "💰"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="text-sm text-[var(--text)]">{kindLabel(e.kind)}</strong>
                          <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
                            {new Date(e.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                            {e.method ? ` · ${e.method}` : ""}
                            {e.reference ? ` · ${e.reference}` : ""}
                            {e.note ? ` · ${e.note}` : ""}
                            {e.hasScreenshot ? ` · 📷 ${t("dep.shotAttached")}` : ""}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-[var(--dim)]">{t("fin.running")}: <strong className="text-[var(--text)]">{fmtExact(e.runningBalance)}</strong></span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className={`block font-display text-[15px] font-extrabold ${noSign ? "text-[var(--text)]" : credit ? "text-emerald-600" : "text-rose-600"}`}>
                            {noSign ? "" : credit ? "+" : "−"}{fmtExact(e.amount)}
                          </span>
                          <span className="mt-1 block"><StatusBadge status={e.status} /></span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        );
      })()}
      </>
      )}
    </div>
  );
}

/* ----------------------------- Seller dashboard --------------------------- */

type SellerTab = "home" | "products" | "orders" | "wallet" | "my" | "plans";

/* Seller bottom bar (mobile/tablet only, FIXED to the viewport bottom
   with safe-area clearance): the single bottom navigation for sellers -
   Shop + Home / Products / Orders / Wallet, with the orders
   pending-shipment badge and the wallet gold dot. Used by SellerView
   itself AND by the App on every other view for sellers, so a seller
   never sees the old app navigation (which lacked Orders) on any
   screen. Desktop uses the sidebar / header pills instead (lg:hidden). */
function SellerBottomBar({
  active,
  onShop,
  onTab,
  pendingShipment,
  walletUnread,
}: {
  active: "shop" | SellerTab | null;
  onShop?: () => void;
  onTab: (tab: SellerTab) => void;
  pendingShipment: number;
  walletUnread: number;
}) {
  const { t } = useUi();
  const allItems: Array<{
    id: "shop" | SellerTab;
    label: string;
    icon: ReactNode;
    badge?: number;
    dot?: boolean;
  }> = [
    { id: "shop", label: t("nav.shop"), icon: aStore },
    { id: "home", label: t("sd.tabHome"), icon: aHome },
    { id: "products", label: t("sd.tabProducts"), icon: aBag },
    { id: "orders", label: t("sd.tabOrders"), icon: aReceipt, badge: pendingShipment },
    { id: "wallet", label: t("sd.tabWallet"), icon: aWallet, dot: walletUnread > 0 },
  ];
  // The Shop entry needs a destination; without one it is omitted
  // rather than rendered as a dead button.
  const items = onShop ? allItems : allItems.filter((it) => it.id !== "shop");
  return (
    <nav
      aria-label="Seller dashboard navigation"
      className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 justify-around rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg lg:hidden"
    >
      {items.map((it) => {
        const isActive = active === it.id;
        const badge = it.badge ?? 0;
        return (
          <button
            key={it.id}
            type="button"
            aria-label={it.id === "orders" && badge > 0 ? `${it.label}, ${badge} pending shipment` : it.id === "wallet" && it.dot ? `${it.label}, ${t("sd.newWalletActivity")}` : it.label}
            aria-current={isActive ? "page" : undefined}
            onClick={() => (it.id === "shop" ? onShop?.() : onTab(it.id))}
            className={`relative flex flex-col items-center gap-0.5 rounded-full px-3 py-1.5 text-[11px] font-semibold ${
              isActive ? "text-[var(--accent)]" : badge > 0 ? "text-[var(--alert)]" : "text-[var(--dim)]"
            }`}
          >
            <span className="relative leading-none">{it.icon}
              {badge > 0 && <span className="absolute -right-3 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--alert)] px-0.5 text-[10px] font-bold text-[var(--alert-ink)]">{badge > 99 ? "99+" : badge}</span>}
              {it.dot && <span aria-hidden className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[var(--gold)]" />}
            </span>
            {it.label}
          </button>
        );
      })}
    </nav>
  );
}

function SellerView({
  user,
  onSignOut,
  initialTab,
  onTabChange,
  onUserUpdated,
  onGoAccount,
  onBecomeSeller,
  onGoSupport,
  onGoShop,
}: {
  user: User;
  onSignOut: () => void;
  initialTab?: SellerTab;
  onTabChange?: (tab: SellerTab) => void;
  onUserUpdated?: (u: NonNullable<User>) => void;
  onGoAccount?: () => void;
  onBecomeSeller?: () => void;
  onGoSupport?: () => void;
  onGoShop?: () => void;
}) {
  const { t, fmt, fmtExact } = useUi();
  const queryClient = useQueryClient();
  const [tab, setTabState] = useState<SellerTab>(initialTab ?? "home");
  const setTab = (next: SellerTab) => {
    setTabState(next);
    onTabChange?.(next);
  };
  const [expanded, setExpanded] = useState(false);
  // Local product search filter (Products tab) - client-side only, no API change.
  const [productFilter, setProductFilter] = useState("");
  // Products tab shows ONLY the seller's own added products (with
  // Remove) — no add-catalog below it. Products are added from the
  // Shop, whose seller cards add directly to the seller's own store.
  // Seller Home carries no Products block of its own either.
  const isSeller = !!user && user.role === "seller";
  const verified = isSeller && user.verificationStatus === "approved";
  // While the application is pending/rejected, poll the fresh account state
  // so an Admin approval (or rejection) lands here without re-login.
  const sessionRefresh = useQuery({
    queryKey: ["my-session", user?.id],
    queryFn: () => api.refreshMySession({}),
    enabled: isSeller,
    refetchInterval: verified ? 60000 : 15000, refetchIntervalInBackground: false,
  });
  useEffect(() => {
    const fresh = sessionRefresh.data?.user;
    if (fresh && user && (fresh.verificationStatus !== user.verificationStatus || fresh.accountFrozen !== (user as any).accountFrozen || fresh.freezeDeadlineAt !== ((user as any).freezeDeadlineAt ?? null))) {
      // refreshMySession returns status fields only (never email/phone),
      // so merge them into the account we already hold instead of
      // replacing it — replacing would wipe the account's own details.
      onUserUpdated?.({ ...user, verificationStatus: fresh.verificationStatus, mustChangePassword: fresh.mustChangePassword, accountFrozen: fresh.accountFrozen, freezeReason: fresh.freezeReason, frozenAt: fresh.frozenAt, freezeDeadlineAt: fresh.freezeDeadlineAt, freezeDeadlineOrderId: fresh.freezeDeadlineOrderId, freezeWarningReason: fresh.freezeWarningReason } as any);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionRefresh.data]);
  const dash = useQuery({
    queryKey: ["seller-dashboard", user?.id],
    queryFn: () => api.sellerDashboard({ sellerId: user!.id }),
    enabled: verified,
  });
  const notifs = useQuery({
    queryKey: ["seller-notifications", user?.id],
    queryFn: () => api.listSellerNotifications({ sellerId: user!.id }),
    enabled: verified,
    // Background refetch stays on so a new order can raise a phone
    // notification while the app sits in the background (2-min cadence
    // keeps Prisma usage low).
    refetchInterval: 120000, refetchIntervalInBackground: true,
  });
  const unreadCount = notifs.data?.unreadCount ?? 0;
  // Phone notifications for new orders (professional, opt-in only —
  // permission is requested solely from the Enable button below, never
  // forced on load). While the app is open/background the poll above
  // detects fresh unread orders and raises a system notification via
  // the service worker. Fully-closed-app push additionally needs
  // server VAPID keys; the SW push handler is already in place.
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unsupported",
  );
  // Next-visit permission prompt (incl. users who installed the app
  // earlier): shown once as a professional bottom prompt; "Later"
  // snoozes it for 7 days so it never nags. Nothing is enabled
  // without the seller tapping Allow + granting browser permission.
  const [notifCardHidden, setNotifCardHidden] = useState<boolean>(() => {
    try { return Number(localStorage.getItem("sheinmart-notif-prompt-snooze") ?? 0) > Date.now(); } catch { return false; }
  });
  const snoozeNotifPrompt = () => {
    setNotifCardHidden(true);
    try { localStorage.setItem("sheinmart-notif-prompt-snooze", String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch { /* ignore */ }
  };
  useEffect(() => {
    if (!verified || !user || notifPerm !== "granted") return;
    const list = notifs.data?.notifications ?? [];
    if (list.length === 0) return;
    const key = `sheinmart-notif-seen-${user.id}`;
    const maxId = Math.max(...list.map((n) => n.id));
    let baseline: number | null = null;
    try { const v = localStorage.getItem(key); baseline = v === null ? null : Number(v); } catch { /* ignore */ }
    if (baseline === null) {
      try { localStorage.setItem(key, String(maxId)); } catch { /* ignore */ }
      return;
    }
    const fresh = list.filter((n) => !n.isRead && n.id > baseline!).slice(0, 3);
    if (fresh.length === 0) return;
    try { localStorage.setItem(key, String(maxId)); } catch { /* ignore */ }
    void (async () => {
      try {
        const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
        for (const n of fresh) {
          const shortName = n.productName.length > 42 ? `${n.productName.slice(0, 41).trimEnd()}…` : n.productName;
          const opts = {
            body: `${t("notif.orderWord")} #${n.orderId} · ${fmtExact(n.amount)} · ${shortName}`,
            icon: "/icon-512.png",
            badge: "/favicon.png",
            tag: `sheinmart-order-${n.orderId}`,
            renotify: true,
            vibrate: [120, 60, 120],
            timestamp: Date.now(),
            data: { url: "/?seller=orders" },
          } as NotificationOptions;
          if (reg) await reg.showNotification(t("notif.newOrder"), opts);
          else new Notification(t("notif.newOrder"), opts);
        }
      } catch { /* notification is best-effort */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifs.data, notifPerm, verified, user?.id]);
  // Closed-app Web Push: register this device with the push service
  // (VAPID public key from the backend) and save the subscription so
  // the server can notify even when the app is fully closed.
  const registerPushSubscription = async () => {
    try {
      if (!user || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { publicKey } = await api.getPushPublicKey({ sellerId: user.id });
        if (!publicKey) return;
        const raw = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (publicKey.length % 4)) % 4));
        const keyBytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) keyBytes[i] = raw.charCodeAt(i);
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
      }
      const json = sub.toJSON();
      if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
        await api.savePushSubscription({ sellerId: user.id, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
      }
    } catch { /* push is best-effort; in-app notifications still work */ }
  };
  // Already-granted sellers (incl. earlier installs): make sure this
  // device is registered for closed-app push, once per dashboard open.
  useEffect(() => {
    if (verified && notifPerm === "granted") void registerPushSubscription();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, notifPerm, user?.id]);
  // Notification tap route: push/local notifications open /?seller=orders
  // — land straight on the Orders tab, then clean the URL.
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get("seller") === "orders") {
        setTab("orders");
        q.delete("seller");
        const rest = q.toString();
        window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const enablePhoneNotifications = async () => {
    try {
      if (typeof Notification === "undefined") { setNotifPerm("unsupported"); return; }
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === "granted") {
        // Baseline at grant time so old unread orders don't burst-notify.
        const list = notifs.data?.notifications ?? [];
        if (user && list.length > 0) {
          try { localStorage.setItem(`sheinmart-notif-seen-${user.id}`, String(Math.max(...list.map((n) => n.id)))); } catch { /* ignore */ }
        }
        await registerPushSubscription();
        const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
        const opts = { body: t("notif.enabledBody"), icon: "/icon-512.png", badge: "/favicon.png", tag: "sheinmart-notif-enabled", vibrate: [80] } as NotificationOptions;
        if (reg) await reg.showNotification("sheinmart", opts);
        else new Notification("sheinmart", opts);
      }
    } catch { /* ignore */ }
  };
  // Per-order "new" highlight: an order stays highlighted (NEW badge)
  // until the seller opens/views THAT order — opening the Orders tab
  // alone no longer clears anything.
  const newOrderIdSet = new Set(
    (notifs.data?.notifications ?? []).filter((n) => !n.isRead).map((n) => n.orderId),
  );
  const markOrderViewed = useMutation({
    mutationFn: (orderId: number) => api.markSellerOrderViewed({ sellerId: user!.id, orderId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["seller-notifications"] }),
  });
  // Formal Admin reminder notices (alert banner until the order is done).
  // Enabled for every seller account so a pending/rejected seller also sees
  // the Admin's decision notice (verified / rejected-with-reason) here.
  const notices = useQuery({
    queryKey: ["seller-notices", user?.id],
    queryFn: () => api.listSellerNotices({ sellerId: user!.id }),
    enabled: isSeller,
    refetchInterval: 120000, refetchIntervalInBackground: false,
  });
  // Timer expiry while the page is open: refetch at the deadline so the
  // countdown flips to the frozen banner without waiting for the poll.
  useEffect(() => {
    const dl = notices.data?.freeze?.freezeDeadlineAt;
    if (!dl || notices.data?.freeze?.accountFrozen) return;
    const ms = new Date(dl).getTime() - Date.now();
    if (ms <= 0) { void notices.refetch(); void sessionRefresh.refetch(); return; }
    const id = setTimeout(() => { void notices.refetch(); void sessionRefresh.refetch(); }, Math.min(ms + 1000, 2147483647));
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notices.data?.freeze?.freezeDeadlineAt, notices.data?.freeze?.accountFrozen]);
  const dismissNotice = useMutation({
    mutationFn: (noticeId: number) => api.dismissSellerNotice({ sellerId: user!.id, noticeId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["seller-notices"] }),
  });

  // Wallet figures for the Orders → Pending "Deliver Order" confirmation:
  // the SAME wallet query and the SAME sellerPayOrderFromWallet action
  // the Wallet page uses — one backend, reached from both places.
  const walletQ = useQuery({
    queryKey: ["wallet", user?.id],
    queryFn: () => api.getWallet({ sellerId: user!.id }),
    enabled: verified,
  });
  // Seller paid plans: current plan + usage + wallet balance + live
  // prices, fetched once per seller. Buying invalidates this query
  // plus the wallet and dashboard so every figure updates at once.
  const planQ = useQuery({
    queryKey: ["seller-plan", user?.id],
    queryFn: () => api.getSellerPlan({ sellerId: user!.id }),
    enabled: isSeller,
  });
  const plan = planQ.data ?? null;
  const pTheme = planTheme(plan?.planId);
  // Buy result, shown INLINE under the clicked plan card (2026-11-07):
  // the old message sat at the top of the Plans tab, so a seller who
  // clicked a card low on the page saw nothing happen until scrolling
  // up. One result only, tied to the card that was clicked — the top
  // message is gone, so nothing ever shows twice. The result scrolls
  // itself into view the moment it appears.
  type BuyResult =
    | { planId: "growth" | "business"; kind: "insufficient"; text: string; priceInr: number; balance: number; shortfall: number }
    | { planId: "growth" | "business"; kind: "done" | "error"; text: string };
  const [buyResult, setBuyResult] = useState<BuyResult | null>(null);
  const [buyingPlanId, setBuyingPlanId] = useState<"growth" | "business" | null>(null);
  const buyResultRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (buyResult) buyResultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [buyResult]);
  const buyPlan = useMutation({
    mutationFn: (planId: "growth" | "business") => api.buyPlanWithWallet({ sellerId: user!.id, planId }),
    onSuccess: (r, planId) => {
      setBuyingPlanId(null);
      queryClient.invalidateQueries({ queryKey: ["seller-plan"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      if (!r.purchased) {
        if (r.reason === "insufficient_balance") {
          setBuyResult({
            planId,
            kind: "insufficient",
            text: t("plan.insufficient").replace("{price}", fmtExact(r.priceInr)).replace("{balance}", fmtExact(r.availableBalance)),
            priceInr: r.priceInr,
            balance: r.availableBalance,
            shortfall: Math.max(0, r.priceInr - r.availableBalance),
          });
          return;
        }
        setBuyResult({
          planId,
          kind: "error",
          text:
            r.reason === "already_have" ? t("plan.alreadyHave")
            : r.reason === "already_business" ? t("plan.alreadyBusiness")
            : r.reason === "plan_disabled" ? t("plan.planDisabled")
            : r.reason === "account_frozen" ? t("freeze.planFrozen")
            : r.reason === "pending_verification" ? t("plan.pendingVerification")
            : t("plan.planDisabled"),
        });
        return;
      }
      setBuyResult({ planId, kind: "done", text: t("plan.bought") });
    },
    onError: (e, planId) => {
      setBuyingPlanId(null);
      setBuyResult({ planId, kind: "error", text: String(e) });
    },
  });
  // Wallet tab dot: unread wallet-credit events (same cache key the
  // app bottom nav reads). Opening the Wallet tab clears the dot at
  // once — the optimistic cache clear removes it immediately, and
  // the mutation marks the events read on the server so a reload
  // keeps it gone. Runs on every entry into the tab, however the
  // seller got there (bottom nav, dashboard tile, or button).
  const walletUnreadQ = useQuery({
    queryKey: ["wallet-unread", user?.id],
    queryFn: () => api.getWalletUnread({ sellerId: user!.id }),
    enabled: isSeller,
    refetchInterval: 120000, refetchIntervalInBackground: false,
  });
  const walletUnread = walletUnreadQ.data?.unreadCount ?? 0;
  const markWalletSeen = useMutation({
    mutationFn: () => api.markWalletSeen({ sellerId: user!.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["wallet-unread"] }),
  });
  useEffect(() => {
    if (tab !== "wallet" || walletUnread <= 0) return;
    queryClient.setQueryData(["wallet-unread", user?.id], { unreadCount: 0 });
    markWalletSeen.mutate();
  }, [tab, walletUnread]);
  const [orderSection, setOrderSection] = useState<"pending" | "shipment" | "completed">("pending");
  const [deliverFor, setDeliverFor] = useState<number | null>(null);
  // Deposit shortcut: when the wallet balance is short (deliver order /
  // buy plan), the Deposit button takes the seller to the Wallet tab
  // with the deposit amount + note prefilled — the deposit itself is
  // always done on the Wallet page, never inline in a dialog.
  const [walletDepositPrefill, setWalletDepositPrefill] = useState<{ amountInr: number; note: string } | null>(null);
  const [deliverMsg, setDeliverMsg] = useState<string | null>(null);
  const [showAllNotices, setShowAllNotices] = useState(false);
  const [deliverErr, setDeliverErr] = useState<string | null>(null);
  const deliverOrder = useMutation({
    mutationFn: (orderId: number) => api.sellerPayOrderFromWallet({ sellerId: user!.id, orderId }),
    onSuccess: (r, orderId) => {
      if (!r.ok) {
        // Insufficient balance: never surface the backend's raw INR
        // error — the dialog already shows the shortfall in the
        // seller's display currency with a Deposit button to Wallet.
        if (/not enough wallet balance/i.test(r.error ?? "")) {
          setDeliverErr(null);
          queryClient.invalidateQueries({ queryKey: ["wallet"] });
          return;
        }
        setDeliverErr(r.error ?? "Payment failed.");
        return;
      }
      setDeliverFor(null);
      setDeliverErr(null);
      setDeliverMsg(`✓ Order #${orderId} — ${r.paidAmount > 0 ? `${t("wpay.paidWord")} ${fmtExact(r.paidAmount)} · ` : ""}${t("sord.shippedOk")} ${t("wpay.newBalance")}: ${fmtExact(r.newBalance)}`);
      setOrderSection("shipment");
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["seller-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["seller-finance"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-orders"] });
    },
    onError: (e) => setDeliverErr(String(e)),
  });

  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null);
  const remove = useMutation({
    mutationFn: (productId: number) =>
      api.removeFromMyStore({ sellerId: user!.id, productId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["seller-products"] });
    },
  });
  if (!user) {
    return (
      <EmptyState
        title={t("sd.signInT")}
        text={t("sd.signInD")}
        actionLabel={t("menu.account")}
        onAction={onGoAccount}
      />
    );
  }
  if (user.role !== "seller") {
    return (
      <EmptyState
        title={t("sd.signInT")}
        text={t("sd.onlySellers")}
        actionLabel={t("menu.becomeSeller")}
        onAction={onBecomeSeller ?? onGoAccount}
      />
    );
  }
  if (!verified) {
    return (
      <div className="space-y-3">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="font-display text-2xl font-bold text-[var(--text)]">
            {user.storeName ?? "My Store"}
          </h2>
          <VerificationBanner user={user} />
        </div>
        {(notices.data?.notices ?? []).slice(0, 1).map((n) => (
          <div
            key={n.id}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"
          >
            <p className="font-display text-sm font-bold text-[var(--text)]">
              📣 {t("snotice.title")}
            </p>
            <p className="mt-1 text-sm text-[var(--text)]">{n.message}</p>
            <p className="mt-1 text-xs text-[var(--dim)]">
              {new Date(n.createdAt).toLocaleString()}
            </p>
            {n.orderId == null && (
              <button
                type="button"
                onClick={() => dismissNotice.mutate(n.id)}
                className="mt-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--text)]"
              >
                {t("snotice.dismiss")}
              </button>
            )}
          </div>
        ))}
        {onGoSupport && (
          <button
            type="button"
            onClick={onGoSupport}
            className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]"
          >
            {t("verif.contactSupport")}
          </button>
        )}
      </div>
    );
  }
  if (dash.isPending)
    return <p className="py-10 text-center text-[var(--dim)]">{t("sd.loading")}</p>;
  if (dash.isError)
    return (
      <div className="py-10 text-center">
        <p className="text-[var(--dim)]">{t("sd.loadError")}</p>
        <button type="button" onClick={() => dash.refetch()} className={goldBtn + " mt-3 px-4 py-2 text-sm"}>{t("common.retry")}</button>
      </div>
    );
  const d = dash.data!;
  const inStore = new Set(d.myProducts.map((p) => p.id));

  const statusTiles = [
    { key: "pending", icon: aShipBox, label: t("sd.pendingShipment"), count: d.pendingShipment },
    { key: "transit", icon: aTruck, label: t("sd.inTransit"), count: d.inTransit },
    { key: "done", icon: aCheckCircle, label: t("sd.completed"), count: d.completed },
    { key: "pay", icon: aCardClock, label: t("sd.pendingPayment"), count: d.pendingPayment },
  ];
  const bigStats = [
    { label: t("sd.totalRevenue"), value: fmtExact(d.totalRevenue), icon: aCoins },
    { label: t("sd.totalOrders"), value: String(d.totalOrders), icon: aCart },
    { label: t("sd.monthlyOrders"), value: String(d.monthlyItems), icon: aCalendar },
    { label: t("sd.totalProfit"), value: fmtExact(d.totalProfit), icon: aMoneyBag },
  ];
  const smallStats = [
    { label: t("sd.numProducts"), value: String(d.myProducts.length) },
    { label: t("sd.shopSales"), value: fmtExact(d.deliveredRevenue) },
    { label: t("sd.orderVolume"), value: String(d.itemsSold) },
    { label: t("sd.serviceRating"), value: d.serviceRating != null ? `★ ${d.serviceRating}` : t("sd.notRated") },
    { label: t("sd.logisticsRating"), value: d.logisticsRating != null ? `★ ${d.logisticsRating}` : t("sd.notRated") },
    { label: t("sd.overallRating"), value: d.overallRating != null ? `★ ${d.overallRating}` : t("sd.notRated") },
  ];
  // The seller bottom bar is the shared SellerBottomBar component
  // (fixed, mobile/tablet only) - it is also rendered by the App on
  // every other view for sellers, so sellers never see the old app
  // navigation on any screen. (The "my" tab id still exists for the
  // set-temporary-password route and the sidebar My Profile entry.)
  // Sidebar row style (desktop seller nav): the active row is the navy
  // accent pill with a gold left bar, matching the drawer active style.
  const sideCls = (active: boolean) =>
    `relative flex items-center gap-3 rounded-xl px-4 py-2.5 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${active ? pTheme.active : "text-[var(--text)] hover:bg-[var(--surface-alt)]"}`;
  // Products tab list after the local search filter (unfiltered by default).
  // Seller catalog bhi price-mix (2026-12-31): bare products upar easy
  // add/show hon, sirf chhote upar na hon. Shop grid jahan se seller
  // Add to My Store karta hai wo pehle hi mix hai; ye uski apni list hai.
  const shownProducts = productFilter.trim()
    ? d.myProducts.filter((p) => `${p.name} ${p.category}`.toLowerCase().includes(productFilter.trim().toLowerCase()))
    : mixProductsByPrice(d.myProducts, 20261231);

  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      {/* Seller sidebar (desktop/tablet lg+ only): the single seller
          navigation - Home / Products / Orders / Wallet / My Profile /
          Customer Support / Back to Shop. Mobile uses the bottom bar
          below instead, so the two never show at once. */}
      <aside className="hidden w-64 shrink-0 self-start lg:sticky lg:top-[calc(var(--header-h,56px)+16px)] lg:block">
        <nav aria-label={t("acc.sellerDash")} className={`flex flex-col gap-1 rounded-2xl border-2 ${pTheme.border} bg-[var(--surface)] p-3 shadow-sm`}>
          <div className={`mb-1.5 rounded-xl px-3 py-2.5 ${pTheme.soft}`}>
            <p className="truncate font-display text-[15px] font-extrabold text-[var(--text)]">{user.storeName ?? user.name}</p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5"><VerifiedNamePill user={user} />{pTheme.paid ? <PlanBadge planId={plan?.planId} bonusPct={plan?.commissionBonusPct} /> : <span className="text-xs font-semibold text-[var(--dim)]">{user.name}</span>}</p>
          </div>
          <button type="button" aria-current={tab === "home" ? "page" : undefined} onClick={() => setTab("home")} className={sideCls(tab === "home")}>
            {tab === "home" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aHome}<span>{t("sd.tabHome")}</span>
          </button>
          <button type="button" aria-current={tab === "products" ? "page" : undefined} onClick={() => setTab("products")} className={sideCls(tab === "products")}>
            {tab === "products" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aBag}<span>{t("sd.tabProducts")}</span>
          </button>
          <button type="button" aria-current={tab === "orders" ? "page" : undefined} onClick={() => setTab("orders")} className={sideCls(tab === "orders")}>
            {tab === "orders" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aReceipt}<span>{t("sd.tabOrders")}</span>
            {d.pendingShipment > 0 && <span className="ml-auto rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-[var(--alert-ink)]">{d.pendingShipment}</span>}
          </button>
          <button type="button" aria-current={tab === "wallet" ? "page" : undefined} onClick={() => setTab("wallet")} className={sideCls(tab === "wallet")}>
            {tab === "wallet" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aWallet}<span>{t("sd.tabWallet")}</span>
            {walletUnread > 0 && <span aria-hidden className="ml-auto h-2 w-2 rounded-full bg-[var(--gold)]" />}
          </button>
          <button type="button" aria-current={tab === "plans" ? "page" : undefined} onClick={() => setTab("plans")} className={sideCls(tab === "plans")}>
            {tab === "plans" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aCrown}<span>{t("sd.tabPlans")}</span>{pTheme.paid && <span className={`ml-auto inline-flex h-[18px] items-center rounded-full px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] ${pTheme.chip}`}>{t(`plan.${plan?.planId}`)}</span>}
          </button>
          <button type="button" aria-current={tab === "my" ? "page" : undefined} onClick={() => setTab("my")} className={sideCls(tab === "my")}>
            {tab === "my" && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
            {aUser}<span>{t("sd.myProfile")}</span>
          </button>
          {onGoSupport && (
            <button type="button" onClick={onGoSupport} className={sideCls(false)}>
              {aChat}<span>{t("menu.support")}</span>
            </button>
          )}
          {onGoShop && (
            <>
              <div aria-hidden className="mx-3 my-1.5 border-t border-[var(--border)]" />
              <button type="button" onClick={onGoShop} className={sideCls(false)}>
                {aArrowLeft}<span>{t("sd.backToShop")}</span>
              </button>
            </>
          )}
        </nav>
      </aside>
      <div className="min-w-0 flex-1 pb-24 lg:pb-0">
      {tab === "home" && (
        <h1 className="mb-4 flex flex-wrap items-center gap-2.5 font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">{t("sd.sellerOverview")}{pTheme.paid && <PlanBadge planId={plan?.planId} bonusPct={plan?.commissionBonusPct} />}</h1>
      )}
      {(notices.data?.freeze?.accountFrozen || notices.data?.freeze?.freezeDeadlineAt) && (
        <div className="mt-3"><SellerFreezeBanner freeze={notices.data.freeze} onGoOrders={() => { setOrderSection("pending"); setTab("orders"); }} onGoSupport={onGoSupport} /></div>
      )}
      {(notices.data?.notices ?? []).length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {(showAllNotices ? (notices.data?.notices ?? []) : (notices.data?.notices ?? []).slice(0, 1)).map((n) => (
            <div key={n.id} role="alert" className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
              <div className="flex items-center gap-2.5 bg-[var(--accent)] px-4 py-2.5 text-[var(--accent-ink)]">
                <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M3 11v3l4 1 9 4V5l-9 4-4 1Z" /><path d="M16 9.5a4 4 0 0 1 0 5" /></svg>
                </span>
                <p className="min-w-0 flex-1 truncate font-display text-sm font-bold">{t("snotice.title")}</p>
                {n.orderId !== null && <span className="shrink-0 rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-bold text-[var(--gold-ink)]">{t("snotice.orderWord")} #{n.orderId}</span>}
              </div>
              <div className="px-4 py-3">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text)]">{n.message.replace(/₹([\d,]+)/g, (_, v) => `$${(Number(String(v).replace(/,/g, "")) / 83).toFixed(2)}`).replace(/0x[a-fA-F0-9]{20,}/g, (m) => `${m.slice(0, 8)}…${m.slice(-6)}`)}</p>
                <p className="mt-2 text-[11px] font-medium text-[var(--dim)]">{new Date(n.createdAt).toLocaleString()}</p>
              {n.orderId !== null ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-[var(--alert)]">⚠ {t("snotice.completeIt")}</span>
                  <button type="button" aria-label={`Complete order ${n.orderId} from Orders`} onClick={() => { setOrderSection("pending"); setTab("orders"); }} className={primaryBtn + " px-3 py-1.5 text-xs"}>{t("snotice.goWallet")}</button>
                </div>
              ) : (
                <button type="button" aria-label="Dismiss this notice" disabled={dismissNotice.isPending} onClick={() => dismissNotice.mutate(n.id)} className="mt-2.5 rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent)]">{t("snotice.dismiss")} ✕</button>
              )}
              </div>
            </div>
          ))}
          {(notices.data?.notices ?? []).length > 1 && (
            <button type="button" onClick={() => setShowAllNotices(!showAllNotices)} className="self-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-bold text-[var(--accent)] shadow-sm">
              {showAllNotices ? "Show less ↑" : `View all ${(notices.data?.notices ?? []).length} notifications ↓`}
            </button>
          )}
        </div>
      )}

      {verified && notifPerm !== "granted" && notifPerm !== "unsupported" && !notifCardHidden && (
        <div role="dialog" aria-label={t("notif.enableTitle")} className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+84px)] z-50 mx-auto flex w-auto max-w-[min(28rem,calc(100vw-16px))] items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 shadow-xl min-[380px]:inset-x-3 min-[380px]:gap-3 min-[380px]:px-3.5 min-[380px]:py-3 sm:bottom-6 sm:px-4">
          <span aria-hidden className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] min-[380px]:flex">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold text-[var(--text)]">{t("notif.enableTitle")}</p>
            <p className="text-xs leading-relaxed text-[var(--dim)]">{notifPerm === "denied" ? t("notif.deniedBody") : t("notif.enableBody")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5">
            {notifPerm !== "denied" && (
              <button type="button" onClick={() => void enablePhoneNotifications()} className={primaryBtn + " whitespace-nowrap px-3.5 py-2 text-xs min-[380px]:px-4"}>{t("notif.enableBtn")}</button>
            )}
            <button type="button" onClick={snoozeNotifPrompt} className="whitespace-nowrap rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-bold text-[var(--dim)] min-[380px]:px-4">{t("notif.laterBtn")}</button>
          </div>
        </div>
      )}

      {tab === "home" && (
        <>
          <section className="mt-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
                {t("sd.shopData")}
              </h3>
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                aria-expanded={expanded}
                className="text-sm font-semibold text-[var(--accent)]"
              >
                {expanded ? t("sd.collapse") : t("sd.expand")} {expanded ? "▲" : "▼"}
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-center min-[520px]:grid-cols-4">
              {statusTiles.map((tile) => {
                const isPending = tile.key === "pending" && tile.count > 0;
                return (
                <button
                  type="button"
                  key={tile.label}
                  onClick={() => {
                    if (tile.key === "pending") { setOrderSection("pending"); setTab("orders"); }
                    else if (tile.key === "transit") { setOrderSection("shipment"); setTab("orders"); }
                    else if (tile.key === "done") { setOrderSection("completed"); setTab("orders"); }
                    else if (tile.key === "pay") setTab("wallet");
                  }}
                  aria-label={`${tile.label}: ${tile.count}`}
                  className={isPending ? "relative rounded-2xl border-2 border-[var(--alert)] bg-[var(--surface)] p-3 shadow-sm" : "relative rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-sm"}
                >
                  {isPending && <span className="absolute right-2.5 top-2.5 h-2 w-2 animate-ping rounded-full bg-[var(--alert)]" aria-hidden />}
                  {tile.count > 0 && (
                    <span className={`absolute left-2.5 top-2.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-display text-[11px] font-bold ${isPending ? "bg-[var(--alert)] text-[var(--alert-ink)]" : "bg-[var(--gold)] text-[var(--gold-ink)]"}`}>
                      {tile.count > 99 ? "99+" : tile.count}
                    </span>
                  )}
                  <div className="mx-auto w-fit text-[var(--accent)]" aria-hidden>
                    {tile.icon}
                  </div>
                  <p className={`mt-2 text-xs leading-tight ${isPending ? "font-bold text-[var(--alert)]" : "font-semibold text-[var(--text)]"}`}>
                    {tile.label}
                  </p>
                  {isPending && <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--alert)]">{t("notif.live")}</p>}
                </button>
                );
              })}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {bigStats.map((s) => (
                <div key={s.label} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-sm sm:p-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--gold)]" aria-hidden>
                    {s.icon}
                  </span>
                  <span className="min-w-0">
                    <span title={s.value} className="block truncate font-display text-xl font-extrabold text-[var(--accent)] sm:text-2xl">{s.value}</span>
                    <span className="block text-xs text-[var(--dim)]">{s.label}</span>
                  </span>
                </div>
              ))}
            </div>
            {expanded && (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {smallStats.map((s) => (
                  <div
                    key={s.label}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-center shadow-sm"
                  >
                    <p className="font-display text-base font-bold text-[var(--text)]">{s.value}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--dim)]">{s.label}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Orders to Complete — pending orders FIRST, each with its
              Deliver action. One tap opens the Orders → Pending section
              with that order's wallet figures ready to confirm. */}
          {(() => {
            const homePending = d.orders.filter((o) => o.status === "Pending" || o.status === "Confirmed");
            const homeFin = new Map((walletQ.data?.financeOrders ?? []).map((f) => [f.orderId, f]));
            return (
              <section aria-label={t("seller.toComplete")} className={`mt-5 rounded-2xl border-2 bg-[var(--surface)] p-4 shadow-sm ${homePending.length > 0 ? "border-[var(--alert)]" : "border-[var(--border)]"}`}>
                <h3 className="flex flex-wrap items-center gap-2.5 font-display text-base font-extrabold text-[var(--text)]">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{aShipBox}</span>
                  {t("seller.toComplete")}
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${homePending.length > 0 ? "bg-[var(--alert)] text-[var(--alert-ink)]" : "bg-[var(--dim)] text-[var(--dim-ink)]"}`}>{t("sord.secPending")}: {homePending.length}</span>
                  {unreadCount > 0 && <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-xs font-bold text-[var(--alert-ink)]">{unreadCount}</span>}
                </h3>
                <p className="mt-1 text-sm text-[var(--dim)]">{t("seller.toCompleteSub")}</p>
                {homePending.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-[var(--border)] px-4 py-4 text-center text-sm text-[var(--dim)]">{t("sord.nonePending")}</p>
                ) : (
                  <div className="mt-3 flex flex-col gap-2">
                    {homePending.slice(0, 5).map((o) => {
                      const fin = homeFin.get(o.id);
                      const isNew = newOrderIdSet.has(o.id);
                      return (
                        <div key={o.id} className={`flex flex-wrap items-center gap-2 rounded-xl border bg-[var(--surface-alt)] px-3 py-3 ${isNew ? "border-[var(--gold)] ring-2 ring-[var(--gold)]/60" : "border-[var(--border)]"}`}>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--text)]">Order #{o.id} · {fmtExact(fin?.orderAmount ?? o.total)}{isNew && <span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--gold-ink)] shadow">✦ {t("sord.newOrderBadge")}</span>}</p>
                            <p className="mt-0.5 text-xs text-[var(--dim)]">{t("sord.yourProfit")}: <strong className="text-[var(--accent)]">{fmtExact(fin?.profit ?? 0)}</strong></p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Deliver order ${o.id} by paying from wallet`}
                            onClick={() => { if (isNew) markOrderViewed.mutate(o.id); setOrderSection("pending"); setDeliverFor(o.id); setDeliverErr(null); setDeliverMsg(null); setTab("orders"); }}
                            className={goldBtn + " px-4 py-2.5 text-sm"}
                          >
                            {t("sord.deliverBtn")}
                          </button>
                        </div>
                      );
                    })}
                    {homePending.length > 5 && (
                      <button type="button" aria-label={t("seller.openOrders")} onClick={() => { setOrderSection("pending"); setTab("orders"); }} className="mt-1 text-sm font-bold text-[var(--accent)]">{t("seller.openOrders")} ({homePending.length}) →</button>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Wallet summary card — the balance at a glance; all wallet
              detail (deposit, withdraw, history) lives in the Wallet page. */}
          <section aria-label={t("seller.walletCardTitle")} className={`mt-5 rounded-2xl p-4 text-white shadow-sm ${plan?.planId === "growth" ? "bg-gradient-to-br from-emerald-700 via-teal-700 to-[#0E4F53]" : plan?.planId === "business" ? "bg-gradient-to-br from-amber-600 via-yellow-600 to-[#7c4a03]" : "bg-[var(--accent)] text-[var(--accent-ink)]"}`}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--accent-ink)]"><span className="flex [&>svg]:h-4 [&>svg]:w-4" aria-hidden>{aWallet}</span> {t("seller.walletCardTitle")} · {t("fin.total")}</p>
                <p className="mt-1 font-display text-2xl font-extrabold">{walletQ.isPending ? "…" : fmtExact(walletQ.data?.totalBalance ?? 0)}</p>
                <p className="mt-0.5 text-xs text-[var(--accent-ink)]">{t("w.balance")}: <strong>{walletQ.isPending ? "…" : fmtExact(walletQ.data?.availableBalance ?? 0)}</strong> · {t("fin.pendingCard")}: <strong>{walletQ.isPending ? "…" : fmtExact(walletQ.data?.pendingOrderHolds ?? 0)}</strong></p>
              </div>
              <button type="button" aria-label={t("seller.goWallet")} onClick={() => setTab("wallet")} className="rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--accent-strong)]">{t("seller.goWallet")}</button>
            </div>
          </section>

          {/* Your Plan card — current plan + usage + expiry + bonus at a
              glance; the full plan list lives in the Plans tab. */}
          {plan && (
            <section aria-label={t("plan.yourPlan")} className={plan.planId === "business" ? "mt-5 rounded-2xl border-2 border-amber-400/70 bg-gradient-to-br from-amber-500/10 via-[var(--surface)] to-[var(--surface)] p-4 shadow-sm" : plan.planId === "growth" ? "mt-5 rounded-2xl border-2 border-emerald-500/50 bg-gradient-to-br from-emerald-500/10 via-[var(--surface)] to-[var(--surface)] p-4 shadow-sm" : "mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"}>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]"><span className="flex text-[var(--gold)] [&>svg]:h-4 [&>svg]:w-4" aria-hidden>{aCrown}</span> {t("plan.yourPlan")} <PlanBadge planId={plan.planId} bonusPct={plan.commissionBonusPct} /></p>
                  <p className="mt-1 text-sm text-[var(--text)]">
                    {plan.productLimit === null
                      ? t("plan.usageUnlimited").replace("{used}", String(plan.productsUsed))
                      : t("plan.usage").replace("{used}", String(plan.productsUsed)).replace("{limit}", String(plan.productLimit))}
                    
                  </p>
                  {plan.expiresAt && <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{t("plan.expires").replace("{date}", new Date(plan.expiresAt).toLocaleDateString())} · {Math.max(0, Math.ceil((new Date(plan.expiresAt).getTime() - Date.now()) / 86400000))} days left</p>}
                  {plan.productLimit !== null && <div className="mt-2 h-2 max-w-xs overflow-hidden rounded-full bg-[var(--surface-alt)]" role="progressbar" aria-valuenow={plan.productsUsed} aria-valuemax={plan.productLimit}><div className={plan.planId === "growth" ? "h-full rounded-full bg-gradient-to-r from-emerald-600 to-teal-400" : "h-full rounded-full bg-[var(--gold)]"} style={{ width: `${Math.min(100, Math.round((plan.productsUsed / Math.max(1, plan.productLimit)) * 100))}%` }} /></div>}
                  {plan.planId !== "free" && <p className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold text-[var(--dim)]"><span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5">{plan.productLimit === null ? t("plan.unlimited") : `${plan.productLimit} ${t("plan.products")}`}</span><span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5">{t("plan.bonus").replace("{pct}", String(plan.commissionBonusPct ?? (plan.planId === "growth" ? 5 : 10)))}</span><span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5">Priority seller badge</span></p>}
                  {(plan as any).activatedByAdmin && <p className="mt-1 inline-flex flex-wrap items-center gap-1 rounded-full bg-[var(--amber-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--gold)]"><span className="flex [&>svg]:h-3 [&>svg]:w-3" aria-hidden>{aCrown}</span>{t("plan.giftedBy")}{(plan as any).giftReason ? ` · ${t("plan.giftReason").replace("{reason}", (plan as any).giftReason)}` : ""}</p>}
                </div>
                <button type="button" onClick={() => setTab("plans")} className={primaryBtn + " px-4 py-2.5 text-sm"}>{t("plan.viewPlans")}</button>
              </div>
            </section>
          )}
        </>
      )}

      {tab === "products" && (
        <>
          {/* This Products tab shows ONLY the seller's own added
              products, as an open list (product, price, profit, stock)
              with Remove on every row — and nothing else below it.
              Products are added from the Shop. */}
          {plan && plan.productLimit !== null && plan.productsUsed >= plan.productLimit && (
            <div role="alert" className="mb-3 rounded-xl border-2 border-[var(--gold)] bg-[var(--amber-bg)] px-4 py-3 text-sm font-semibold text-[var(--text)]">
              {t("plan.limitBannerFull").replace("{limit}", String(plan.productLimit)).replace("{plan}", t(`plan.${plan.planId}`))}
              <button type="button" onClick={() => setTab("plans")} className="ml-2 font-bold text-[var(--accent)]">{t("plan.viewPlans")}</button>
            </div>
          )}
          {plan && plan.productLimit !== null && plan.productsUsed < plan.productLimit && plan.productsUsed >= Math.floor(plan.productLimit * 0.8) && (
            <div role="status" className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3 text-sm text-[var(--text)]">
              {t("plan.limitBanner").replace("{used}", String(plan.productsUsed)).replace("{limit}", String(plan.productLimit)).replace("{plan}", t(`plan.${plan.planId}`))}
              <button type="button" onClick={() => setTab("plans")} className="ml-2 font-bold text-[var(--accent)]">{t("plan.viewPlans")}</button>
            </div>
          )}
          <section aria-label={t("sd.myProducts")} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="flex items-center gap-2.5 font-display text-lg font-extrabold text-[var(--text)]">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-ink)]" aria-hidden>{aBag}</span>
                {t("sd.myProducts")} <span className="text-[var(--dim)]">({d.myProducts.length})</span>
              </h3>
              <label className="ml-auto flex min-w-44 flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 focus-within:ring-2 focus-within:ring-[var(--gold)] sm:flex-none">
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[var(--dim)]"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                <input type="search" value={productFilter} onChange={(e) => setProductFilter(e.target.value)} placeholder={t("shop.searchPlaceholder")} aria-label={t("shop.searchPlaceholder")} className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]" />
              </label>
            </div>
            {shownProducts.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">{d.myProducts.length === 0 ? t("sd.emptyStore") : t("sd.noMatch")}</p>
            ) : (
              <div className="mt-3 flex flex-col gap-2">
                {shownProducts.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:flex-nowrap"
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg">
                      <ProductImage product={p} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--text)]">{p.name}</p>
                      <p className="mt-0.5 text-xs text-[var(--dim)]">{p.category}</p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                        {t("shop.base")} {fmt(p.basePrice)} · {t("sd.buyerPrice")}{" "}
                        <strong className="text-[var(--text)]">{fmt(p.buyerPrice)}</strong> ·{" "}
                        {t("sd.profit")}{" "}
                        <strong className="text-[var(--accent)]">
                          {fmt(p.profitAmount)} ({p.profitPercent}%)
</strong>
                      </p>
                    </div>
                    {confirmRemoveId === p.id ? (
                      <>
                        <button
                          type="button"
                          aria-label={`Confirm remove ${p.name} from my store`}
                          onClick={() => { remove.mutate(p.id); setConfirmRemoveId(null); }}
                          disabled={remove.isPending}
                          className="min-h-10 shrink-0 rounded-lg bg-rose-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                        >
                          {t("adm.confirmQ")}
                        </button>
                        <button
                          type="button"
                          aria-label={`Keep ${p.name} in my store`}
                          onClick={() => setConfirmRemoveId(null)}
                          className="min-h-10 shrink-0 px-2 py-2 text-sm font-semibold text-[var(--dim)]"
                        >
                          {t("adm.cancel")}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remove ${p.name} from my store`}
                        onClick={() => setConfirmRemoveId(p.id)}
                        disabled={remove.isPending}
                        className="min-h-10 shrink-0 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm font-bold text-[var(--danger-text-600)] disabled:opacity-50"
                      >
                        {t("sd.remove")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* NO add-catalog below (owner's request): this Products tab
              shows ONLY the products this seller has added to their
              store, each with Remove. Products are added from the Shop
              (seller cards add directly to the seller's own store). */}
        </>
      )}

      {tab === "plans" && (
        <>
          <h1 className="mb-1 font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">{t("plan.title")}</h1>
          <p className="text-sm text-[var(--dim)]">{t("plan.sub")}</p>
          {plan && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 shadow-sm">
              <span className="text-sm text-[var(--text)]">{t("plan.walletBalance")}: <strong>{fmtExact(plan.availableBalance)}</strong></span>
              <span className="text-sm text-[var(--text)]">{plan.productLimit === null ? t("plan.usageUnlimited").replace("{used}", String(plan.productsUsed)) : t("plan.usage").replace("{used}", String(plan.productsUsed)).replace("{limit}", String(plan.productLimit))}</span>
              {plan.expiresAt && <span className="text-sm text-[var(--dim)]">{t("plan.expires").replace("{date}", new Date(plan.expiresAt).toLocaleDateString())}</span>}
              <button type="button" onClick={() => setTab("wallet")} className="ml-auto text-sm font-bold text-[var(--accent)]">{t("seller.goWallet")} →</button>
            </div>
          )}
          {!verified && (
            <p className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3 text-sm text-[var(--dim)]">{t("plan.pendingVerification")}</p>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {([
              { id: "free" as const, priceUsd: 0, priceInr: 0, enabled: true, limit: 100, bonus: 0 },
              { id: "growth" as const, priceUsd: plan?.growthPriceUsd ?? 300, priceInr: plan?.growthPriceInr ?? 24900, enabled: plan?.growthEnabled ?? true, limit: 500, bonus: 5 },
              { id: "business" as const, priceUsd: plan?.businessPriceUsd ?? 500, priceInr: plan?.businessPriceInr ?? 41500, enabled: plan?.businessEnabled ?? true, limit: null, bonus: 10 },
            ] as const).map((c) => {
              const isCurrent = plan?.planId === c.id;
              return (
                <div key={c.id} className={`relative flex flex-col overflow-hidden rounded-2xl border-2 p-5 shadow-sm ${c.id === "growth" ? "border-emerald-500/60 bg-gradient-to-b from-emerald-600/15 via-[var(--surface)] to-[var(--surface)]" : c.id === "business" ? "border-amber-400/80 bg-gradient-to-b from-amber-500/20 via-[var(--surface)] to-[var(--surface)]" : "border-[var(--border)] bg-[var(--surface)]"} ${isCurrent ? (c.id === "growth" ? "ring-2 ring-emerald-400/60" : "ring-2 ring-amber-400/60") : ""}`}>
                  {isCurrent && <span className={`absolute right-4 top-4 inline-flex h-[18px] items-center rounded-full border px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] ${c.id === "growth" ? "border-emerald-700/25 bg-emerald-600/10 text-emerald-700" : "border-amber-700/25 bg-amber-500/10 text-amber-700"}`}>{t("plan.current")}</span>}
                  <h3 className="flex items-center gap-2 font-display text-xl font-extrabold text-[var(--text)]">{c.id !== "free" && <span className={`flex h-7 w-7 items-center justify-center rounded-full border [&>svg]:h-3.5 [&>svg]:w-3.5 ${c.id === "growth" ? "border-emerald-700/25 bg-emerald-600/10 text-emerald-700" : "border-amber-700/25 bg-amber-500/10 text-amber-700"}`} aria-hidden>{aCrown}</span>}{t(`plan.${c.id}`)}</h3>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">{t(`plan.${c.id}Desc`)}</p>
                  <p className="mt-3 font-display text-3xl font-extrabold text-[var(--text)]">
                    {c.priceUsd === 0 ? t("plan.free") : `$${c.priceUsd}`}
                    {c.priceUsd > 0 && <span className="ml-1 text-sm font-semibold text-[var(--dim)]">{t("plan.perYear")}</span>}
                  </p>
                  {c.priceUsd > 0 && <p className="mt-0.5 text-xs text-[var(--dim)]">{t("plan.walletPrice").replace("{inr}", fmtExact(c.priceInr))}</p>}
                  <ul className="mt-3 flex flex-col gap-1.5 text-sm text-[var(--text)]">
                    <li>✓ {c.limit === null ? t("plan.unlimited") : `${c.limit} ${t("plan.products")}`}</li>
                    <li>✓ {c.bonus === 0 ? t("plan.bonusNone") : t("plan.bonus").replace("{pct}", String(c.bonus))}</li>
                    {c.id !== "free" && <li>✓ Priority seller badge</li>}
                    <li>✓ {c.priceUsd === 0 ? t("plan.noExpiry") : t("plan.validity")}</li>
                  </ul>
                  <div className="mt-4">
                    {isCurrent ? (
                      <span className="inline-block rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)]">✓ {t("plan.current")}</span>
                    ) : c.id === "free" ? (
                      <span className="text-sm text-[var(--dim)]">—</span>
                    ) : !c.enabled ? (
                      <span className="text-sm font-semibold text-[var(--dim)]">{t("plan.disabled")}</span>
                    ) : (
                      <button type="button" disabled={!verified || buyPlan.isPending} onClick={() => { setBuyResult(null); setBuyingPlanId(c.id); buyPlan.mutate(c.id); }} className={goldBtn + " flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm disabled:opacity-50"}>{buyPlan.isPending && buyingPlanId === c.id ? (<><span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /><span>{t("plan.buying")}</span></>) : t("plan.buy")}</button>
                    )}
                  </div>
                  {buyResult && buyResult.planId === c.id && (
                    <div ref={buyResultRef} role="status" className={`mt-3 rounded-xl border px-4 py-3 text-sm ${buyResult.kind === "done" ? "border-[var(--border)] bg-[var(--success-bg)] text-[var(--success-text)]" : "border-[var(--gold)] bg-[var(--amber-bg)] text-[var(--text)]"}`}>
                      <p className="font-semibold">{buyResult.text}</p>
                      {buyResult.kind === "insufficient" && (
                        <>
                          <p className="mt-1.5">{t("plan.shortfall").replace("{amount}", fmtExact(buyResult.shortfall))}</p>
                          <button type="button" onClick={() => { setWalletDepositPrefill({ amountInr: buyResult.shortfall, note: t("plan.depNote") }); setTab("wallet"); }} className="mt-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]">{t("sord.depositHere").replace("{amount}", fmtExact(buyResult.shortfall))}</button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {tab === "orders" && (() => {
        // Three clearly separated sections — an order lives in exactly
        // one and moves sections when its status changes. Nothing mixed.
        const pendingOrders = d.orders.filter((o) => o.status === "Pending" || o.status === "Confirmed");
        const shipmentOrders = d.orders.filter((o) => o.status === "Shipped");
        const completedOrders = d.orders.filter((o) => o.status === "Delivered");
        const sectionOrders = orderSection === "pending" ? pendingOrders : orderSection === "shipment" ? shipmentOrders : completedOrders;
        // History shows ONLY orders in no working section above (i.e.
        // Cancelled orders) — an order never appears twice on this page.
        const sectionIds = new Set([...pendingOrders, ...shipmentOrders, ...completedOrders].map((x) => x.id));
        const historyOrders = d.orderHistory.filter((o) => !sectionIds.has(o.id));
        const finByOrder = new Map((walletQ.data?.financeOrders ?? []).map((f) => [f.orderId, f]));
        const walletBalance = walletQ.data?.availableBalance ?? 0;
        const walletPending = walletQ.data?.pendingOrderHolds ?? 0;
        const walletTotal = walletQ.data?.totalBalance ?? walletBalance + walletPending;
        const sectionTabs = [
          { id: "pending" as const, label: t("sord.secPending"), icon: aShipBox, count: pendingOrders.length },
          { id: "shipment" as const, label: t("sord.secShipment"), icon: aTruck, count: shipmentOrders.length },
          { id: "completed" as const, label: t("sord.secCompleted"), icon: aCheckCircle, count: completedOrders.length },
        ];
        return (
          <>
            <div className={orderSection === "pending" && pendingOrders.length > 0 ? "rounded-xl border-2 border-[var(--alert)] bg-[var(--alert-bg)] px-4 py-3" : ""}>
              <h3 className="flex flex-wrap items-center gap-2.5 font-display text-lg font-extrabold text-[var(--text)]">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{aReceipt}</span>
                {t("sd.myOrders")} <span className="text-[var(--dim)]">({d.orders.length})</span>
                {pendingOrders.length > 0 && (
                  <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-[var(--alert)] px-2.5 py-1 text-xs font-bold text-[var(--alert-ink)]">
                    ● {pendingOrders.length} {t("sd.pendingShipment")} — {t("notif.live")}
                  </span>
                )}
                {pendingOrders.some((o) => newOrderIdSet.has(o.id)) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--gold)] px-2.5 py-1 text-xs font-extrabold text-[var(--gold-ink)] shadow">
                    ✦ {t("sord.newOrderBadge")} ({pendingOrders.filter((o) => newOrderIdSet.has(o.id)).length})
                  </span>
                )}
              </h3>
            </div>

            {/* Section tabs: Pending / Shipment / Completed — counts live inside the section, not on the tabs */}
            <div className="mt-3 flex gap-1.5" role="tablist" aria-label={t("sd.myOrders")}>
              {sectionTabs.map((st) => {
                const active = orderSection === st.id;
                const alertTab = st.id === "pending" && st.count > 0;
                const newInTab = st.id === "pending" ? pendingOrders.filter((o) => newOrderIdSet.has(o.id)).length : 0;
                return (
                  <button
                    key={st.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`${st.label}${newInTab > 0 ? `, ${newInTab} new` : ""}`}
                    onClick={() => { setOrderSection(st.id); setDeliverFor(null); setDeliverErr(null); }}
                    className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-center text-xs font-bold leading-tight min-[420px]:text-[13px] sm:flex-row sm:gap-1.5 sm:px-2 sm:py-2.5 sm:text-sm ${active ? (alertTab ? "bg-[var(--alert)] text-[var(--alert-ink)]" : "bg-[var(--accent)] text-[var(--accent-ink)]") : alertTab ? "border-2 border-[var(--alert)] bg-[var(--alert-bg)] text-[var(--alert)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}
                  >
                    <span aria-hidden className="flex [&>svg]:h-5 [&>svg]:w-5">{st.icon}</span> {st.label} <span className="rounded-full bg-[var(--surface-alt)] px-1.5 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">{st.count}</span>
                    {newInTab > 0 && <span className="rounded-full bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--gold-ink)] shadow">NEW {newInTab}</span>}
                  </button>
                );
              })}
            </div>

            {deliverMsg && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">{deliverMsg}</p>}

            <div className="mt-4" />
            {sectionOrders.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-center text-sm text-[var(--dim)]">{orderSection === "pending" ? t("sord.nonePending") : orderSection === "shipment" ? t("sord.noneShipment") : t("sord.noneCompleted")}</p>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                {sectionOrders.map((o) => {
                  const isPendingShip = o.status === "Pending" || o.status === "Confirmed";
                  const isNew = isPendingShip && newOrderIdSet.has(o.id);
                  const isShipment = o.status === "Shipped";
                  const fin = finByOrder.get(o.id);
                  const payable = fin?.payableCost ?? 0;
                  const profit = fin?.profit ?? 0;
                  const orderAmount = fin?.orderAmount ?? o.total;
                  const short = payable > 0 && walletBalance < payable;
                  const shortfall = short ? payable - walletBalance : 0;
                  const pendingDep = walletQ.data?.pendingDeposit ?? 0;
                  const confirming = deliverFor === o.id;
                  return (
                    <div
                      key={o.id}
                      onClick={isNew ? () => markOrderViewed.mutate(o.id) : undefined}
                      className={isNew ? "cursor-pointer rounded-xl ring-2 ring-[var(--gold)] ring-offset-1 shadow-[0_0_0_4px_rgba(217,119,6,0.18)]" : isPendingShip ? "rounded-xl ring-2 ring-[var(--alert)] ring-offset-1 shadow-[0_0_0_4px_rgba(220,38,38,0.12)]" : ""}
                    >
                      {isNew && (
                        <p className="flex items-center gap-2 rounded-t-xl bg-[var(--alert)] px-3 py-1.5 text-xs font-bold text-[var(--alert-ink)]">
                          <span className="h-2 w-2 animate-ping rounded-full bg-white" aria-hidden /> ✦ {t("sord.newOrderBadge")}
                        </p>
                      )}
                      {isShipment && (
                        <p className="flex items-center gap-2 rounded-t-xl bg-[var(--amber)] px-3 py-1.5 text-xs font-bold text-[#451a03]">
                          <span aria-hidden>⏳</span> {t("sord.waitingApproval")}
                        </p>
                      )}
                      <OrderCard order={o} hideItems codActor={{ role: "seller", id: user.id }} />
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-xl border border-t-0 border-[var(--border)] bg-[var(--surface-alt)] px-4 py-2.5 text-sm">
                        <span className="text-[var(--dim)]">Seller pays: <strong className="font-display text-[var(--text)]">{fmtExact(payable)}</strong> <span className="text-xs">(Profit +{fmtExact(profit)})</span></span>
                        <span className="text-xs font-semibold text-[var(--dim)]">Wallet: <strong className="text-[var(--accent)]">{fmtExact(walletBalance)}</strong></span>
                      </div>
                      {orderSection === "pending" && (
                        <div className="rounded-b-xl border border-t-0 border-[var(--border)] bg-[var(--surface)] px-4 pb-4 pt-3">
                          {!confirming ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm text-[var(--dim)]">
                                {t("sord.yourProfit")}: <strong className="text-[var(--accent)]">{fmtExact(profit)}</strong>
                              </p>
                              <button
                                type="button"
                                aria-label={`Deliver order ${o.id} by paying from wallet`}
                                onClick={() => { setDeliverFor(o.id); setDeliverErr(null); setDeliverMsg(null); }}
                                className={goldBtn + " ml-auto px-4 py-2 text-sm"}
                              >
                                {t("sord.deliverBtn")}
                              </button>
                            </div>
                          ) : (
                            <div role="group" aria-label={`${t("sord.deliverTitle")} — Order #${o.id}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
                              <p className="font-display text-sm font-bold text-[var(--text)]">{t("sord.deliverTitle")} — Order #{o.id}</p>
                              <dl className="mt-3 flex flex-col gap-2 text-sm tabular-nums">
                                <div className="flex items-baseline justify-between gap-3">
                                  <dt className="text-[var(--dim)]">{t("sord.walletBalance")} ({t("w.balance")})</dt>
                                  <dd className="font-display font-bold text-[var(--text)]">{walletQ.isPending ? "…" : fmtExact(walletBalance)}</dd>
                                </div>
                                <div className="flex items-baseline justify-between gap-3">
                                  <dt className="text-[var(--dim)]">{t("sord.orderAmountLine")}</dt>
                                  <dd className="font-display font-bold text-[var(--text)]">{fmtExact(orderAmount)}</dd>
                                </div>
                                <div className="flex items-baseline justify-between gap-3">
                                  <dt className="text-[var(--dim)]">{t("sord.payFromWallet")}</dt>
                                  <dd className="font-display font-bold text-[var(--text)]">−{fmtExact(payable)}</dd>
                                </div>
                                <div className="flex items-baseline justify-between gap-3">
                                  <dt className="text-[var(--dim)]">{t("sord.yourProfit")}</dt>
                                  <dd className="font-display font-bold text-[var(--accent)]">+{fmtExact(profit)}</dd>
                                </div>
                                {short ? (
                                  <div className="flex items-baseline justify-between gap-3 border-t border-[var(--border)] pt-1.5">
                                    <dt className="font-semibold text-[var(--danger-text-700)]">{t("sord.stillNeeded")}</dt>
                                    <dd className="font-display font-extrabold text-[var(--danger-text-700)]">{fmtExact(shortfall)}</dd>
                                  </div>
                                ) : (
                                  <>
                                    <div className="flex items-baseline justify-between gap-3 border-t border-[var(--border)] pt-1.5">
                                      <dt className="text-[var(--dim)]">{t("sord.afterShipAvailable")}</dt>
                                      <dd className="shrink-0 font-display font-bold text-[var(--text)]">{fmtExact(walletBalance - payable)}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                      <dt className="text-[var(--dim)]">{t("sord.afterShipPending")}</dt>
                                      <dd className="shrink-0 font-display font-bold text-[var(--text)]">{fmtExact(walletPending + payable)}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                      <dt className="font-semibold text-[var(--text)]">{t("sord.afterShipTotal")}</dt>
                                      <dd className="font-display font-extrabold text-[var(--text)]">{fmtExact(walletTotal)}</dd>
                                    </div>
                                  </>
                                )}
                              </dl>
                              <p className="mt-3 border-t border-[var(--border)] pt-2.5 text-xs leading-snug text-[var(--dim)]">{t("sord.onComplete")}</p>
                              {short && <p role="alert" className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">⚠ {t("sord.shortLine").replace("{balance}", fmtExact(walletBalance)).replace("{amount}", fmtExact(shortfall))}</p>}
                              {short && pendingDep > 0 && <p role="status" className="mt-1.5 rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-xs font-semibold leading-snug text-[var(--text)]">⏳ {t("sord.pendingDepLine").replace("{amount}", fmtExact(pendingDep))}</p>}
                              {deliverErr && <p role="alert" className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">⚠ {deliverErr}</p>}
                              <div className="mt-3 flex flex-wrap gap-2">
                                {short ? (
                                  <button
                                    type="button"
                                    aria-label={`Deposit money in wallet to deliver order ${o.id}`}
                                    onClick={() => { setWalletDepositPrefill({ amountInr: shortfall, note: t("sord.depNoteOrder").replace("{id}", String(o.id)) }); setTab("wallet"); }}
                                    className={goldBtn + " px-4 py-2 text-sm"}
                                  >
                                    💰 {t("sord.depositHere").replace("{amount}", fmtExact(shortfall))}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`Confirm pay from wallet and deliver order ${o.id}`}
                                    disabled={deliverOrder.isPending}
                                    onClick={() => deliverOrder.mutate(o.id)}
                                    className={goldBtn + " px-4 py-2 text-sm"}
                                  >
                                    {deliverOrder.isPending ? t("sord.delivering") : t("sord.confirmDeliver")}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Cancel delivering order ${o.id}`}
                                  disabled={deliverOrder.isPending}
                                  onClick={() => { setDeliverFor(null); setDeliverErr(null); }}
                                  className={ghostBtn + " px-4 py-2 text-sm"}
                                >
                                  {t("adm.cancel")}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Order History — ONLY the orders in no working section
                above, i.e. Cancelled orders (newest first). An order
                lives in exactly one place: Pending, Shipment or
                Completed above, or here if it was cancelled — never in
                two places at once. Seller-side only — the Wallet
                shows money, never order history. */}
            <section aria-label={t("sord.historyTitle")} className="mt-8 border-t-2 border-[var(--border)] pt-5">
              <h3 className="font-display text-lg font-bold text-[var(--text)]">
                📜 {t("sord.historyTitle")}
              </h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("sord.historySub")}</p>
              {historyOrders.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-center text-sm text-[var(--dim)]">{t("sord.historyEmpty")}</p>
              ) : (
                <div className="mt-3 flex flex-col gap-3">
                  {historyOrders.map((o) => {
                    const mine = o.items.filter((it) => inStore.has(it.productId));
                    const myAmount = mine.reduce((s, it) => s + it.buyerPrice * it.qty, 0);
                    const myProfit = mine.reduce((s, it) => s + it.profitAmount * it.qty, 0);
                    const cancelled = o.status === "Cancelled";
                    return (
                      <div key={o.id}>
                        <OrderCard order={o} hideItems codActor={{ role: "seller", id: user.id }} />
                        <p className="mt-1.5 flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
                          <span className="text-[var(--dim)]">
                            {t("sord.sellerShare")}: <strong className="text-[var(--text)]">{fmtExact(myAmount)}</strong>
                          </span>
                          {cancelled ? (
                            <span className="font-semibold text-[var(--dim)]">{t("sord.historyCancelled")}</span>
                          ) : (
                            <span className="text-[var(--dim)]">
                              {t("sord.yourProfit")}: <strong className="text-[var(--accent)]">{fmtExact(myProfit)}</strong>
                            </span>
                          )}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        );
      })()}

      {tab === "wallet" && (
        <div>
          <WalletPanel user={user} onGoSupport={onGoSupport} initialDeposit={walletDepositPrefill} onInitialDepositUsed={() => setWalletDepositPrefill(null)} />
        </div>
      )}

      {tab === "my" && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-display text-lg font-bold text-[var(--text)]">{t("sd.myProfile")}</h3>
          <dl className="mt-3 flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sa.fullName")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sa.email")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.email ?? (user.phone ? fmtPhone(user.phone, user.country) : "—")}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sa.storeName")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.storeName ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("acc.country")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.country ?? t("acc.notSet")}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sd.photoFile")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.photoFileName ?? t("sd.noFile")}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sd.logoFile")}</dt>
              <dd className="font-medium text-[var(--text)]">{user.storeLogoFileName ?? t("sd.noFile")}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-[var(--dim)]">{t("sd.verification")}</dt>
              <dd>
                <StatusBadge status={user.verificationStatus} />
              </dd>
            </div>
          </dl>
          <SellerMediaEditor user={user} onUpdated={onUserUpdated} />
          <button type="button" onClick={onSignOut} className={ghostBtn + " mt-4"}>
            {t("acc.signOut")}
          </button>
          <ChangeMyPasswordPanel userId={user.id} onDone={() => { if (user) onUserUpdated?.({ ...user, mustChangePassword: false }); }} />
        </div>
      )}

      {/* Seller bottom bar: the shared fixed bar (see SellerBottomBar) -
          one bar for sellers on every screen. */}
      <SellerBottomBar
        active={tab}
        onShop={onGoShop}
        onTab={setTab}
        pendingShipment={d.pendingShipment}
        walletUnread={walletUnread}
      />
    </div>
    </div>
  );
}

/* -------------------------------- Admin ---------------------------------- */

const ORDER_STATUSES = [
  "Pending",
  "Confirmed",
  "Shipped",
  "Delivered",
  "Cancelled",
] as const;

type AdminSection = "overview" | "sellers" | "users" | "products" | "sellerProducts" | "profit" | "orders" | "wallet" | "support" | "reviews" | "plans" | "theme" | "settings";
type DocKind = "photo" | "logo" | "docFront" | "docBack";

// Admin → Reviews (2026-10-31): manages BOTH kinds of homepage
// carousel content in one place — real buyer reviews (hide/show only;
// they are written by buyers on Delivered orders, never by the admin)
// and store-added entries (add, hide/show, delete). Store entries are
// labelled "Added by store" on the homepage and never carry a customer
// name, rating or verified mark. The section switch hides the whole
// carousel from visitors without deleting anything.
function AdminPlansSection({ adminId }: { adminId: number }) {
  const { t, fmt } = useUi();
  const queryClient = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const purchQ = useQuery({ queryKey: ["admin-plan-purchases", adminId], queryFn: () => api.listPlanPurchases({ adminId }) });
  const sellersQ = useQuery({ queryKey: ["seller-applications", adminId], queryFn: () => api.listSellerApplications({ adminId }) });
  const giftSellers = (sellersQ.data?.applications ?? []).filter((a: any) => a.verificationStatus === "approved");
  const [giftSellerId, setGiftSellerId] = useState("");
  const [giftPlan, setGiftPlan] = useState<"growth" | "business">("business");
  const [giftMonths, setGiftMonths] = useState("3");
  const [giftReason, setGiftReason] = useState("Excellent store rating and customer service.");
  const [giftCustom, setGiftCustom] = useState("");
  const [giftConfirm, setGiftConfirm] = useState(false);
  const [giftMsg, setGiftMsg] = useState<string | null>(null);
  const giftReasons = ["Excellent store rating and customer service.", "Fast and reliable order completion.", "Trusted seller with consistent performance.", "Top sales performance this period.", "Welcome bonus from sheinmart."];
  const giftSeller = giftSellers.find((a: any) => String(a.id) === giftSellerId);
  const giftFinalReason = giftReason === "__custom" ? giftCustom.trim() : giftReason;
  const giftMut = useMutation({
    mutationFn: () => api.adminActivateSellerPlan({ adminId, sellerId: Number(giftSellerId), planId: giftPlan, months: Math.min(36, Math.max(1, parseInt(giftMonths, 10) || 1)), reason: giftFinalReason }),
    onSuccess: (r: any) => { setGiftConfirm(false); if (!r.ok) { setGiftMsg(r.error ?? "Failed."); return; } setGiftMsg(t("adm.planGiftDone")); queryClient.invalidateQueries({ queryKey: ["admin-plan-purchases"] }); queryClient.invalidateQueries({ queryKey: ["seller-applications"] }); },
    onError: (e) => { setGiftConfirm(false); setGiftMsg(String((e as Error).message ?? e)); },
  });
  const [growthPrice, setGrowthPrice] = useState("");
  const [businessPrice, setBusinessPrice] = useState("");
  const [growthOn, setGrowthOn] = useState(true);
  const [businessOn, setBusinessOn] = useState(true);
  const [init, setInit] = useState(false);
  useEffect(() => {
    if (settingsQ.data && !init) {
      setGrowthPrice(String(settingsQ.data.planGrowthPriceUsd ?? 300));
      setBusinessPrice(String(settingsQ.data.planBusinessPriceUsd ?? 500));
      setGrowthOn(settingsQ.data.planGrowthEnabled ?? true);
      setBusinessOn(settingsQ.data.planBusinessEnabled ?? true);
      setInit(true);
    }
  }, [settingsQ.data]);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const st = settingsQ.data!;
      return api.updateSettings({
        userId: adminId,
        storeName: st.storeName,
        supportWhatsapp: st.supportWhatsapp,
        supportEmail: st.supportEmail,
        defaultProfitPercent: st.defaultProfitPercent,
        planGrowthPriceUsd: Math.max(1, parseInt(growthPrice, 10) || 300),
        planBusinessPriceUsd: Math.max(1, parseInt(businessPrice, 10) || 500),
        planGrowthEnabled: growthOn,
        planBusinessEnabled: businessOn,
      });
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["settings"] }); setSaveMsg(t("adm.planSaved")); },
    onError: (e) => setSaveMsg(String(e)),
  });
  const purchases = purchQ.data?.purchases ?? [];
  return (
    <div className="mt-3 flex flex-col gap-4">
      <form
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={(e) => { e.preventDefault(); setSaveMsg(null); save.mutate(); }}
      >
        <p className="font-semibold text-[var(--text)]">{t("adm.planTitle")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.planSub")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("adm.planGrowthPrice")}>
            <input type="number" inputMode="numeric" min={1} value={growthPrice} onChange={(e) => setGrowthPrice(e.target.value)} className={inputCls} aria-label="Growth plan price in USD" />
          </Field>
          <Field label={t("adm.planBusinessPrice")}>
            <input type="number" inputMode="numeric" min={1} value={businessPrice} onChange={(e) => setBusinessPrice(e.target.value)} className={inputCls} aria-label="Business plan price in USD" />
          </Field>
          <SwitchRow label={t("adm.planGrowthOn")} checked={growthOn} onToggle={() => setGrowthOn(!growthOn)} switchLabel="Growth plan ON or OFF" />
          <SwitchRow label={t("adm.planBusinessOn")} checked={businessOn} onToggle={() => setBusinessOn(!businessOn)} switchLabel="Business plan ON or OFF" />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button type="submit" disabled={save.isPending || !settingsQ.data} className={primaryBtn + " px-4 py-2 text-sm"}>{t("adm.planSave")}</button>
          {saveMsg && <span className="text-sm text-[var(--dim)]">{saveMsg}</span>}
        </div>
      </form>
      <div className="rounded-xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4">
        <p className="flex items-center gap-2 font-semibold text-[var(--text)]"><span className="flex text-[var(--gold)] [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{aCrown}</span>{t("adm.planGiftTitle")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.planGiftSub")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("adm.planGiftSeller")}>
            <select value={giftSellerId} onChange={(e) => setGiftSellerId(e.target.value)} className={inputCls} aria-label={t("adm.planGiftSeller")}>
              <option value="">—</option>
              {giftSellers.map((a: any) => <option key={a.id} value={a.id}>{a.storeName ?? a.name} · {a.name}</option>)}
            </select>
          </Field>
          <Field label={t("adm.planGiftPlan")}>
            <select value={giftPlan} onChange={(e) => setGiftPlan(e.target.value as "growth" | "business")} className={inputCls} aria-label={t("adm.planGiftPlan")}>
              <option value="business">{t("plan.business")} · +10%</option>
              <option value="growth">{t("plan.growth")} · +5%</option>
            </select>
          </Field>
          <Field label={t("adm.planGiftMonths")}>
            <input type="number" inputMode="numeric" min={1} max={36} value={giftMonths} onChange={(e) => setGiftMonths(e.target.value)} className={inputCls} aria-label={t("adm.planGiftMonths")} />
          </Field>
          <Field label={t("adm.planGiftReason")}>
            <select value={giftReason} onChange={(e) => setGiftReason(e.target.value)} className={inputCls} aria-label={t("adm.planGiftReason")}>
              {giftReasons.map((r) => <option key={r} value={r}>{r}</option>)}
              <option value="__custom">{t("adm.planGiftCustom")}</option>
            </select>
          </Field>
        </div>
        {giftReason === "__custom" && <input value={giftCustom} onChange={(e) => setGiftCustom(e.target.value)} placeholder={t("adm.planGiftCustom")} className={inputCls + " mt-3 w-full"} aria-label={t("adm.planGiftCustom")} />}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={!giftSellerId || !giftFinalReason || giftMut.isPending} onClick={() => { setGiftMsg(null); setGiftConfirm(true); }} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{t("adm.planGiftBtn")}</button>
          {giftMsg && <span className="text-sm font-semibold text-[var(--text)]">{giftMsg}</span>}
        </div>
        {giftConfirm && giftSeller && (
          <div className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl">
            <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm font-semibold text-[var(--text)]">{t("adm.planGiftConfirm").replace("{plan}", t(`plan.${giftPlan}`)).replace("{seller}", giftSeller.storeName ?? giftSeller.name).replace("{months}", String(Math.min(36, Math.max(1, parseInt(giftMonths, 10) || 1))))}<span className="block text-xs font-normal text-[var(--dim)]">{giftFinalReason}</span></p>
              <button type="button" onClick={() => setGiftConfirm(false)} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--text)]">Cancel</button>
              <button type="button" disabled={giftMut.isPending} onClick={() => giftMut.mutate()} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{giftMut.isPending ? "Sending…" : t("adm.planGiftBtn")}</button>
            </div>
          </div>
        )}
      </div>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-semibold text-[var(--text)]">{t("adm.planPurchases")}</p>
        {purchases.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.planNoPurchases")}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {purchases.map((p: any) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 text-[var(--text)]"><strong>{p.sellerName}</strong>{p.storeName ? ` · ${p.storeName}` : ""} · {t(`plan.${p.planId}`)}</span>
                <span className="font-bold text-[var(--text)]">{p.method === "Admin Gift" ? t("plan.giftedBy") : `$${p.amountUsd}`}</span>
                <span className="text-[var(--dim)]">{p.method}{p.note ? ` · ${p.note}` : ""}{p.expiresAt ? ` · ${t("plan.expires").replace("{date}", new Date(p.expiresAt).toLocaleDateString())}` : ""}</span>
                <span className="text-[var(--dim)]">{p.status}</span>
                <span className="text-xs text-[var(--dim)]">{new Date(p.createdAt).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AdminReviewsSection({ adminId }: { adminId: number }) {
  const { t } = useUi();
  const queryClient = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const allQ = useQuery({ queryKey: ["admin-reviews", adminId], queryFn: () => api.listAllReviews({ adminId }) });
  const storeQ = useQuery({ queryKey: ["admin-store-entries", adminId], queryFn: () => api.listAllStoreEntries({ adminId }) });
  const [entryText, setEntryText] = useState("");
  const [entryMsg, setEntryMsg] = useState<string | null>(null);
  const [deleteArmed, setDeleteArmed] = useState<number | null>(null);
  const inv = () => {
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    queryClient.invalidateQueries({ queryKey: ["admin-reviews"] });
    queryClient.invalidateQueries({ queryKey: ["admin-store-entries"] });
    queryClient.invalidateQueries({ queryKey: ["recent-reviews"] });
    queryClient.invalidateQueries({ queryKey: ["store-entries"] });
  };
  const sectionOn = settingsQ.data?.reviewsSectionEnabled ?? true;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-semibold text-[var(--text)]">{t("adm.revSection")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.revSectionNote")}</p>
        <button
          type="button"
          onClick={async () => { await api.adminSetReviewsSectionEnabled({ adminId, enabled: sectionOn ? 0 : 1 }); inv(); }}
          className={primaryBtn + " mt-3 px-4 py-2 text-sm"}
        >
          {sectionOn ? t("adm.turnOffSection") : t("adm.turnOnSection")}
        </button>
      </div>
      <form
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const text = entryText.trim();
          if (!text) return;
          const r = await api.adminAddStoreEntry({ adminId, text });
          if (!r.ok) { setEntryMsg(r.error ?? "Failed."); return; }
          setEntryMsg(t("adm.storeEntryAdded"));
          setEntryText("");
          inv();
        }}
      >
        <p className="font-semibold text-[var(--text)]">{t("adm.addStoreEntry")}</p>
        <textarea
          value={entryText}
          maxLength={500}
          onChange={(e) => setEntryText(e.target.value)}
          placeholder={t("adm.storeEntryPh")}
          className={inputCls + " mt-2 min-h-[5rem] w-full"}
          aria-label="Store entry message"
        />
        <div className="mt-2 flex items-center gap-3">
          <button type="submit" className={primaryBtn + " px-4 py-2 text-sm"}>{t("adm.addStoreEntry")}</button>
          {entryMsg && <span className="text-sm text-[var(--dim)]">{entryMsg}</span>}
        </div>
      </form>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-semibold text-[var(--text)]">{t("adm.storeEntries")}</p>
        {(storeQ.data?.entries ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noStoreEntries")}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {(storeQ.data?.entries ?? []).map((en: any) => (
              <li key={en.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 text-[var(--text)]">{en.text}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${en.visible === 1 ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}>{en.visible === 1 ? t("adm.showEntry") : t("adm.hideEntry")}</span>
                <button type="button" onClick={async () => { await api.adminSetStoreEntryVisible({ adminId, entryId: en.id, visible: en.visible === 1 ? 0 : 1 }); inv(); }} className="font-semibold text-[var(--accent)]">{en.visible === 1 ? t("adm.hideEntry") : t("adm.showEntry")}</button>
                {deleteArmed === en.id ? (
                  <span className="flex items-center gap-2">
                    <button type="button" onClick={async () => { await api.adminDeleteStoreEntry({ adminId, entryId: en.id }); setDeleteArmed(null); inv(); }} className="font-bold text-rose-600">{t("adm.delete")}</button>
                    <button type="button" onClick={() => setDeleteArmed(null)} className="text-[var(--dim)]">{t("adm.cancel")}</button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setDeleteArmed(en.id)} className="font-semibold text-rose-600">{t("adm.delete")}</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-semibold text-[var(--text)]">{t("adm.buyerReviews")}</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.revModNote")}</p>
        {(allQ.data?.reviews ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noBuyerReviews")}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {(allQ.data?.reviews ?? []).map((r: any) => (
              <li key={r.id} className="rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm">
                <p className="font-semibold text-[var(--text)]">
                  <span className="text-[var(--gold)]">{"★".repeat(r.rating)}</span>
                  <span className="text-[var(--dim)]">{"☆".repeat(5 - r.rating)}</span>
                  <span className="ml-1">{r.buyerName} · {r.productName}</span>
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${r.status === "approved" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : r.status === "rejected" ? "bg-rose-100 text-rose-700" : "bg-[var(--amber-bg)] text-[var(--gold)]"}`}>{r.status === "approved" ? t("adm.revApproved") : r.status === "rejected" ? t("adm.revRejected") : t("adm.revPending")}</span>
                </p>
                {r.comment && <p className="mt-1 text-[var(--text)]">{r.comment}</p>}
                <div className="mt-1 flex flex-wrap gap-3">
                  {r.status === "pending" && (<>
                    <button type="button" onClick={async () => { await api.adminModerateReview({ adminId, reviewId: r.id, decision: "approve" }); inv(); }} className="font-semibold text-[var(--accent)]">{t("adm.approve")}</button>
                    <button type="button" onClick={async () => { await api.adminModerateReview({ adminId, reviewId: r.id, decision: "reject" }); inv(); }} className="font-semibold text-rose-600">{t("adm.reject")}</button>
                  </>)}
                  {r.status === "approved" && (
                    <button type="button" onClick={async () => { await api.adminSetReviewVisible({ adminId, reviewId: r.id, visible: r.visible === 1 ? 0 : 1 }); inv(); }} className="font-semibold text-[var(--accent)]">{r.visible === 1 ? t("adm.hideEntry") : t("adm.showEntry")}</button>
                  )}
                  {r.status === "rejected" && (
                    <button type="button" onClick={async () => { await api.adminModerateReview({ adminId, reviewId: r.id, decision: "approve" }); inv(); }} className="font-semibold text-[var(--accent)]">{t("adm.approve")}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SellerDocCard({ adminId, sellerId, kind, label, fileName, hasFile, contentType, size, onView }: {
  adminId: number; sellerId: number; kind: DocKind; label: string; fileName: string | null; hasFile: boolean; contentType: string | null; size: number | null;
  onView: (v: { sellerId: number; kind: DocKind; label: string }) => void;
}) {
  const { t } = useUi();
  const doc = useQuery({ queryKey: ["admin-doc", adminId, sellerId, kind], queryFn: () => api.adminGetDocumentUrl({ adminId, sellerId, kind }), enabled: hasFile });
  const directUrl = doc.data?.url ?? null;
  const url = useSignedBlobUrl(directUrl, hasFile);
  const isImg = (contentType ?? doc.data?.contentType ?? "").startsWith("image/");
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{label}</p>
      {hasFile && isImg && url && <img src={url} alt={label} className="mt-2 h-24 w-full rounded-lg object-cover" />}
      <p className="mt-2 break-words text-sm font-medium text-[var(--text)]">{fileName ?? t("adm.noFile")}</p>
      {(contentType || size) && <p className="text-xs text-[var(--dim)]">{contentType ?? ""}{size ? ` · ${formatBytes(size)}` : ""}</p>}
      {hasFile ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" aria-label={`Open ${label}`} onClick={() => onView({ sellerId, kind, label })} className={primaryBtn + " px-3 py-1.5 text-xs"}>{t("adm.openView")}</button>
          {url && <a href={url} download={fileName ?? label} target="_blank" rel="noreferrer" className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("adm.download")}</a>}
        </div>
      ) : fileName ? (
        <p className="mt-2 rounded-lg bg-[var(--warning-bg)] px-2 py-1.5 text-xs text-[var(--warning-text)]">{t("adm.docOldNote")}</p>
      ) : (<p className="mt-1 text-xs text-[var(--dim)]">{t("adm.noFile")}</p>)}
    </div>
  );
}

// One customer's live-chat thread, embedded inside that customer's own
// Admin section (Seller Accounts detail / Users rows): the Admin reads and
// replies to this exact customer here, and replies land in the customer's
// Support live chat as usual. Opening the thread while the customer is
// waiting marks the chat activity seen. The whole conversation can be
// deleted (two-step, naming the customer); the customer can chat again
// afterwards.
function CustomerChatPanel({ adminId, userId, customerName }: { adminId: number; userId: number; customerName: string }) {
  const { t } = useUi();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletedMsg, setDeletedMsg] = useState<string | null>(null);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const chat = useQuery({ queryKey: ["chat-messages", userId], queryFn: () => api.listChatMessages({ userId }), refetchInterval: 20000, refetchIntervalInBackground: false });
  const messages = chat.data?.messages ?? [];
  const lastMsg = messages[messages.length - 1];
  const markSeen = useMutation({
    mutationFn: () => api.adminMarkActivitySeen({ adminId, kind: "chat", refId: userId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-activity"] }),
  });
  const seenForRef = useRef(0);
  useEffect(() => {
    if (lastMsg && lastMsg.sender === "customer" && seenForRef.current !== lastMsg.id) {
      seenForRef.current = lastMsg.id;
      markSeen.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMsg?.id]);
  // The panel mounts when the Admin opens this customer's Chat tab:
  // bring it directly into view (thread + input), keep the thread
  // scrolled to the latest message, and focus the reply input — the
  // Admin never has to scroll to find the conversation.
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelFocusedRef = useRef(false);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);
  useEffect(() => {
    if (panelFocusedRef.current || chat.isPending) return;
    panelFocusedRef.current = true;
    const timer = window.setTimeout(() => {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
      inputRef.current?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.isPending]);
  const [pendingAtt, setPendingAtt] = useState<ChatAttachmentData | null>(null);
  const [attErr, setAttErr] = useState<string | null>(null);
  async function pickAttachment(f: File | null) {
    setAttErr(null);
    if (!f) return;
    const r = await readChatAttachment(f);
    if (!r.ok) { setAttErr(r.error); return; }
    setPendingAtt(r.att);
  }
  const send = useMutation({
    mutationFn: () => api.adminReplyChat({ adminId, userId, message: draft, ...(pendingAtt ? { attachment: pendingAtt } : {}) }),
    onSuccess: (r) => {
      if (!r.ok) { setAttErr(r.error ?? "The reply could not be sent. Please try again."); return; }
      setDraft(""); setPendingAtt(null); setAttErr(null);
      queryClient.invalidateQueries({ queryKey: ["chat-messages"] }); queryClient.invalidateQueries({ queryKey: ["admin-chats"] }); queryClient.invalidateQueries({ queryKey: ["admin-activity"] });
    },
    onError: (e) => setAttErr(String(e)),
  });
  const del = useMutation({
    mutationFn: () => api.adminDeleteChatThread({ adminId, userId }),
    onSuccess: (r) => {
      if (!r.ok) { setDeleteErr(r.error ?? "Failed."); return; }
      setConfirmingDelete(false);
      setDeletedMsg(t("chat.deletedOk"));
      queryClient.invalidateQueries({ queryKey: ["chat-messages"] });
      queryClient.invalidateQueries({ queryKey: ["admin-chats"] });
      queryClient.invalidateQueries({ queryKey: ["admin-activity"] });
    },
    onError: (e) => setDeleteErr(String(e)),
  });
  return (
    <div ref={panelRef} className="mt-4 scroll-mt-[calc(var(--header-h,3.5rem)+1rem)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <h4 className="flex flex-wrap items-center gap-2 font-display font-bold text-[var(--text)]">
        {t("chat.withCustomer")} — {customerName}
        {lastMsg?.sender === "customer" && <span className="rounded-full bg-[var(--alert-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--alert)]">{t("chat.waiting")}</span>}
      </h4>
      {deletedMsg && <p role="status" className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {deletedMsg}</p>}
      {messages.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">{t("chat.empty")}</p>
      ) : (
        <div ref={listRef} className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
          {messages.map((m) => (
            <ChatBubble key={m.id} m={m} requesterId={adminId} ownSender="admin" ownLabel={t("sup.admin")} otherLabel={customerName} />
          ))}
        </div>
      )}
      {attErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {attErr}</p>}
      <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim() || pendingAtt) send.mutate(); }}>
        <ChatAttachPicker pickerId={`admin-chat-attach-${userId}`} pending={pendingAtt} onPick={pickAttachment} onClear={() => setPendingAtt(null)} />
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("adm.replyPh")} className={inputCls + " h-11 min-w-0 flex-1 rounded-full! px-4! shadow-sm"} aria-label={`Reply to ${customerName}`} />
        <button type="submit" aria-label={`Send reply to ${customerName}`} disabled={(!draft.trim() && !pendingAtt) || send.isPending} className={primaryBtn + " shrink-0"}>{t("adm.send")}</button>
      </form>
      {messages.length > 0 && !confirmingDelete && (
        <button type="button" aria-label={`Delete chat conversation with ${customerName}`} onClick={() => { setConfirmingDelete(true); setDeleteErr(null); setDeletedMsg(null); }} className="mt-3 text-sm font-bold text-rose-600">{t("chat.deleteBtn")}</button>
      )}
      {confirmingDelete && (
        <div className="mt-3 rounded-xl border-2 border-rose-300 bg-[var(--danger-bg)] p-3">
          <p className="text-sm font-bold text-[var(--danger-text)]">{t("chat.deleteQ")} {customerName}?</p>
          <p className="mt-0.5 text-xs text-[var(--danger-text-800)]">{t("chat.deleteNote")}</p>
          {deleteErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-700">⚠ {deleteErr}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" aria-label={`Confirm delete chat with ${customerName}`} disabled={del.isPending} onClick={() => del.mutate()} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{t("chat.confirmDelete")}</button>
            <button type="button" aria-label="Cancel delete chat" onClick={() => setConfirmingDelete(false)} className={ghostBtn + " px-3 py-1.5 text-sm"}>{t("adm.cancel")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* One ON/OFF switch row (Language & Prices settings). The switch itself is
   a real button with role="switch"; a disabled row (English — always ON,
   or the last currency still ON) shows its reason instead of toggling. */
function SwitchRow({
  label,
  note,
  checked,
  onToggle,
  disabled,
  disabledNote,
  switchLabel,
}: {
  label: string;
  note?: string;
  checked: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  disabledNote?: string;
  switchLabel: string;
}) {
  const { t } = useUi();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-[var(--text)]">{label}</span>
        {note && <span className="block text-xs leading-snug text-[var(--dim)]">{note}</span>}
        {disabled && disabledNote && <span className="block text-xs leading-snug text-[var(--dim)]">{disabledNote}</span>}
      </span>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${checked ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"}`}>
        {checked ? t("lp.on") : t("lp.off")}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={switchLabel}
        disabled={disabled || !onToggle}
        onClick={onToggle}
        className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-emerald-600" : "bg-[var(--dim)]"}`}
      >
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-7" : "left-1"}`} />
      </button>
    </div>
  );
}

/* The payment screenshot attached to ONE prepaid order (Admin view).
   Same on-demand pattern as DepositScreenshotView: the button loads
   the image URL (getOrderPaymentProofUrl serves Admins only) and shows
   it inline with a download link, so the Pay First payment can be
   checked from the order itself. */
function OrderPaymentProofView({ orderId, adminId }: { orderId: number; adminId: number }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["order-payment-proof", adminId, orderId],
    queryFn: () => api.getOrderPaymentProofUrl({ adminId, orderId }),
    enabled: open,
  });
  const signedProofUrl = useSignedBlobUrl(q.data?.url ?? null, open);
  if (!open) {
    return (
      <button type="button" aria-label={`View payment proof for order ${orderId}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--accent)]">
        🖼 {t("order.viewProof")}
      </button>
    );
  }
  const url = signedProofUrl;
  const name = q.data?.fileName ?? t("co.payShotLabel");
  return (
    <div className="mt-2" onClick={(e) => e.stopPropagation()}>
      {q.isPending ? (
        <p className="text-sm text-[var(--dim)]">{t("common.loading")}</p>
      ) : url ? (
        <div className="flex flex-col gap-2">
          <img src={url} alt={name} className="max-h-64 w-auto max-w-full rounded-lg border border-[var(--border)] object-contain" />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--dim)]">{name}{q.data?.size ? ` · ${formatBytes(q.data.size)}` : ""}</span>
            <a href={url} download={name} target="_blank" rel="noreferrer" aria-label={`${t("adm.download")}: ${name}`} className="font-bold text-[var(--accent)]">
              {t("adm.download")}
            </a>
            <button type="button" aria-label="Hide payment proof" onClick={() => setOpen(false)} className="font-bold text-[var(--dim)]">
              ✕
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--dim)]">{t("order.proofAttached")}</p>
      )}
    </div>
  );
}

/* The payment screenshot attached to ONE deposit request (Admin view).
   A "View Screenshot" button loads the image URL on demand
   (getDepositScreenshotUrl serves Admins only) and shows the image
   inline with a download link, so it can be checked before approving
   the deposit. */
function DepositScreenshotView({ txId, adminId }: { txId: number; adminId: number }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["deposit-screenshot", adminId, txId],
    queryFn: () => api.getDepositScreenshotUrl({ adminId, txId }),
    enabled: open,
  });
  const signedShotUrl = useSignedBlobUrl(q.data?.url ?? null, open);
  if (!open) {
    return (
      <button type="button" aria-label={`View payment screenshot for wallet request ${txId}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--accent)]">
        🖼 {t("dep.viewShot")}
      </button>
    );
  }
  const url = signedShotUrl;
  const name = q.data?.fileName ?? t("dep.shotLabel");
  return (
    <div className="mt-2" onClick={(e) => e.stopPropagation()}>
      {q.isPending ? (
        <p className="text-sm text-[var(--dim)]">{t("common.loading")}</p>
      ) : url ? (
        <div className="flex flex-col gap-2">
          <img src={url} alt={name} className="max-h-64 w-auto max-w-full rounded-lg border border-[var(--border)] object-contain" />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--dim)]">{name}{q.data?.size ? ` · ${formatBytes(q.data.size)}` : ""}</span>
            <a href={url} download={name} target="_blank" rel="noreferrer" aria-label={`${t("adm.download")}: ${name}`} className="font-bold text-[var(--accent)]">
              {t("adm.download")}
            </a>
            <button type="button" aria-label="Hide payment screenshot" onClick={() => setOpen(false)} className="font-bold text-[var(--dim)]">
              ✕
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--dim)]">{t("dep.shotAttached")}</p>
      )}
    </div>
  );
}

/* Pay & Withdraw confirmation for ONE pending withdrawal request. Shows
   the full breakdown before the Admin confirms: customer, requested
   amount, the payout destination the customer gave, the wallet balance
   before payment (available + this request's held amount), the amount to
   deduct, and the balance after. The optional payment reference (e.g.
   UPI transaction ID) is recorded on the request when paid. */
function PayWithdrawPanel({
  request,
  paymentRef,
  onPaymentRefChange,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  request: WalletRequest;
  paymentRef: string;
  onPaymentRefChange: (v: string) => void;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t, fmt, fmtExact } = useUi();
  const balanceBefore = request.sellerAvailableBalance + request.amount;
  const balanceAfter = request.sellerAvailableBalance;
  const rows: Array<[string, string, boolean?]> = [
    [t("wp.customer"), `${request.sellerName}${request.storeName ? ` · ${request.storeName}` : ""}`],
    [t("wp.requested"), fmtExact(request.amount), true],
    [t("wp.payoutTo"), `${request.method}${request.reference ? ` · ${request.reference}` : ""}${request.details ? ` · ${request.details}` : ""}`],
    [t("wp.currentBalance"), fmtExact(balanceBefore)],
    [t("wp.deduct"), `− ${fmtExact(request.amount)}`, true],
    [t("wp.afterBalance"), fmtExact(balanceAfter), true],
  ];
  return (
    <div className="mt-3 rounded-xl border-2 border-emerald-600/50 bg-[var(--success-bg)] p-3" role="group" aria-label={`${t("wp.payTitle")} #${request.id}`}>
      <p className="font-display text-sm font-bold text-[var(--text)]">💸 {t("wp.payTitle")} #{request.id}</p>
      <dl className="mt-2 flex flex-col gap-1.5 text-sm">
        {rows.map(([k, v, strong]) => (
          <div key={k} className="flex flex-wrap items-baseline gap-x-2">
            <dt className="shrink-0 text-[var(--dim)]">{k}:</dt>
            <dd className={`min-w-0 break-words ${strong ? "font-display font-bold text-[var(--text)]" : "font-semibold text-[var(--text)]"}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {request.method === "USDT (Crypto)" && (
        <p className="mt-2 text-sm text-[var(--text)]">
          {t("wp.usdtApprox")}: <strong className="font-display">USDT {(request.amount / 83).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
          <span className="text-xs text-[var(--dim)]"> (₹83 = 1 USDT)</span>
        </p>
      )}
      <p className="mt-2 text-xs leading-snug text-[var(--dim)]">{t("wp.realMoneyNote")}</p>
      <div className="mt-3">
        <Field label={t("wp.payRef")}>
          <input value={paymentRef} onChange={(e) => onPaymentRefChange(e.target.value)} placeholder={t("wp.payRefPh")} className={inputCls} aria-label={`Payment reference for withdrawal request ${request.id}`} />
        </Field>
      </div>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" aria-label={`Confirm pay and withdraw for request ${request.id}`} disabled={busy} onClick={onConfirm} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">✓ {t("wp.confirmPay")}</button>
        <button type="button" aria-label={`Cancel pay and withdraw for request ${request.id}`} disabled={busy} onClick={onCancel} className={ghostBtn + " px-3 py-2 text-sm"}>{t("adm.cancel")}</button>
      </div>
    </div>
  );
}

function AdminView({ user, settings, onUserUpdated, onBackToStore, previewTheme, onPreviewTheme }: { user: User; settings: ApiResponse<typeof api, "getSettings"> | undefined; onUserUpdated?: (u: NonNullable<User>) => void; onBackToStore?: () => void; previewTheme?: string | null; onPreviewTheme?: (t: string | null) => void }) {
  const { t, fmt, fmtExact, currency, lang } = useUi();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<AdminSection>(() => { try { const a = new URLSearchParams(window.location.search).get("admin"); return a === "orders" || a === "wallet" ? a : "overview"; } catch { return "overview"; } });
  // Admin closed-app push: same Web Push system as sellers, keyed by
  // the admin's user id. Allow once -> lock-screen alerts for seller
  // delivery, deposit and withdraw even with the app fully closed.
  const [adminNotifPerm, setAdminNotifPerm] = useState<string>(() => typeof Notification !== "undefined" ? Notification.permission : "unsupported");
  const [adminNotifHidden, setAdminNotifHidden] = useState<boolean>(() => { try { return Number(localStorage.getItem("sheinmart-admin-notif-snooze") ?? 0) > Date.now(); } catch { return false; } });
  const registerAdminPush = async () => {
    try {
      if (!user || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { publicKey } = await api.getPushPublicKey({ sellerId: user.id });
        if (!publicKey) return;
        const raw = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (publicKey.length % 4)) % 4));
        const keyBytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) keyBytes[i] = raw.charCodeAt(i);
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
      }
      const json = sub.toJSON();
      if (json.endpoint && json.keys?.p256dh && json.keys?.auth) await api.savePushSubscription({ sellerId: user.id, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
    } catch { /* best-effort */ }
  };
  useEffect(() => { if (user?.role === "admin" && adminNotifPerm === "granted") void registerAdminPush(); /* eslint-disable-next-line */ }, [user?.id, adminNotifPerm]);
  useEffect(() => { try { const q = new URLSearchParams(window.location.search); if (q.has("admin")) { q.delete("admin"); const rest = q.toString(); window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "")); } } catch { /* ignore */ } }, []);
  const enableAdminNotifications = async () => {
    try {
      if (typeof Notification === "undefined") { setAdminNotifPerm("unsupported"); return; }
      const res = await Notification.requestPermission(); setAdminNotifPerm(res);
      if (res === "granted") {
        await registerAdminPush();
        const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
        const opts = { body: t("notif.adminEnabledBody"), icon: "/icon-512.png", badge: "/favicon.png", tag: "sheinmart-admin-notif-enabled", vibrate: [80] } as NotificationOptions;
        if (reg) await reg.showNotification("sheinmart Admin", opts); else new Notification("sheinmart Admin", opts);
      }
    } catch { /* ignore */ }
  };
  const snoozeAdminNotif = () => { setAdminNotifHidden(true); try { localStorage.setItem("sheinmart-admin-notif-snooze", String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch { /* ignore */ } };
  // Premium sidebar: open as an overlay drawer on mobile, fixed panel
  // on desktop (sticky within the page).
  const [adminNavOpen, setAdminNavOpen] = useState(false);
  const [selectedSellerId, setSelectedSellerId] = useState<number | null>(null);
  const ratingServiceRef = useRef<HTMLSelectElement>(null);
  const ratingLogisticsRef = useRef<HTMLSelectElement>(null);
  const ratingOverallRef = useRef<HTMLSelectElement>(null);
  const [ratingMsg, setRatingMsg] = useState<{ ok: boolean; text: string; sellerId: number } | null>(null);
  const [visitAdd, setVisitAdd] = useState("");
  const [visitAddMsg, setVisitAddMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [viewer, setViewer] = useState<{ sellerId: number; kind: DocKind; label: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; role: "seller" | "buyer"; title: string; detail: string } | null>(null);
  const [reviewConfirm, setReviewConfirm] = useState<{ sellerId: number; decision: "approved" | "rejected"; name: string; storeName?: string | null; reason?: string; detail: boolean } | null>(null);
  const [freezeConfirm, setFreezeConfirm] = useState<{ sellerId: number; name: string; storeName?: string | null; mode: "freeze" | "unfreeze" | "timer" | "cancelTimer"; hours: string; reason: string; orderId?: number | null } | null>(null);
  const [freezeMsg, setFreezeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<string | null>(null);
  const [creditAmount, setCreditAmount] = useState("");
  const [creditNote, setCreditNote] = useState("Manual credit");
  const [creditErr, setCreditErr] = useState<string | null>(null);
  const [creditOk, setCreditOk] = useState<string | null>(null);
  // Pay & Withdraw (pending withdrawal requests) + Admin Direct Withdraw
  const [payTargetId, setPayTargetId] = useState<number | null>(null);
  const [rejectTargetId, setRejectTargetId] = useState<number | null>(null);
  const [rejectReasonText, setRejectReasonText] = useState("");
  const [editDepId, setEditDepId] = useState<number | null>(null);
  const [editDepAmount, setEditDepAmount] = useState("");
  const [editDepConfirm, setEditDepConfirm] = useState(false);
  const [editDepErr, setEditDepErr] = useState<string | null>(null);
  const [editDepOk, setEditDepOk] = useState<string | null>(null);
  const [payRef, setPayRef] = useState("");
  const [payErr, setPayErr] = useState<string | null>(null);
  const [payOk, setPayOk] = useState<string | null>(null);
  const [awAmount, setAwAmount] = useState("");
  const [awNote, setAwNote] = useState("");
  const [awReview, setAwReview] = useState(false);
  const [awErr, setAwErr] = useState<string | null>(null);
  const [awOk, setAwOk] = useState<string | null>(null);
  // Admin Accounts (Settings → Admin Accounts): Gmail / password / add admin
  const [gmailForm, setGmailForm] = useState({ newEmail: "", currentPassword: "" });
  const [gmailTouched, setGmailTouched] = useState(false);
  const [gmailServerErr, setGmailServerErr] = useState<string | null>(null);
  const [gmailOk, setGmailOk] = useState<string | null>(null);
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [pwTouched, setPwTouched] = useState(false);
  const [pwServerErr, setPwServerErr] = useState<string | null>(null);
  const [pwOk, setPwOk] = useState<string | null>(null);
  const [addAdminForm, setAddAdminForm] = useState({ name: "", email: "", password: "", confirmPassword: "", creatorPassword: "" });
  const [addAdminTouched, setAddAdminTouched] = useState(false);
  const [addAdminServerErr, setAddAdminServerErr] = useState<string | null>(null);
  const [addAdminOk, setAddAdminOk] = useState<string | null>(null);
  const [resetTargetId, setResetTargetId] = useState<number | null>(null);
  const [resetForm, setResetForm] = useState({ newPassword: "", confirmPassword: "", actorPassword: "" });
  const [resetTouched, setResetTouched] = useState(false);
  const [resetServerErr, setResetServerErr] = useState<string | null>(null);
  const [resetOk, setResetOk] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ id: number; name: string; email: string } | null>(null);
  const [removePassword, setRemovePassword] = useState("");
  const [removeTouched, setRemoveTouched] = useState(false);
  const [removeServerErr, setRemoveServerErr] = useState<string | null>(null);
  const [removeOk, setRemoveOk] = useState<string | null>(null);
  // Bulk Profit % (Products section, top panel)
  type BulkSlabRow = { enabled: boolean; fromPrice: string; toPrice: string; minPercent: string; maxPercent: string };
  const [bulkScopeType, setBulkScopeType] = useState<"all" | "category" | "price_range">("all");
  const [bulkCategory, setBulkCategory] = useState("Electronics");
  const [bulkMinPrice, setBulkMinPrice] = useState("");
  const [bulkMaxPrice, setBulkMaxPrice] = useState("");
  const [bulkMode, setBulkMode] = useState<"fixed" | "random" | "slabs">("random");
  const [bulkFixed, setBulkFixed] = useState("20");
  const [bulkRandomMin, setBulkRandomMin] = useState("10");
  const [bulkRandomMax, setBulkRandomMax] = useState("15");
  const [bulkSlabs, setBulkSlabs] = useState<BulkSlabRow[]>([
    { enabled: true, fromPrice: "0", toPrice: "999", minPercent: "10", maxPercent: "15" },
    { enabled: true, fromPrice: "1000", toPrice: "4999", minPercent: "15", maxPercent: "25" },
    { enabled: true, fromPrice: "5000", toPrice: "", minPercent: "20", maxPercent: "30" },
    { enabled: false, fromPrice: "", toPrice: "", minPercent: "", maxPercent: "" },
  ]);
  const [bulkTouched, setBulkTouched] = useState(false);
  const [bulkPreview, setBulkPreview] = useState<ApiResponse<typeof api, "previewBulkProfit"> | null>(null);
  const [bulkServerErr, setBulkServerErr] = useState<string | null>(null);
  const [bulkApplied, setBulkApplied] = useState<string | null>(null);
  const [bulkConfirming, setBulkConfirming] = useState(false);

  const overview = useQuery({ queryKey: ["admin-overview", user?.id], queryFn: () => api.adminOverview({ adminId: user!.id }), enabled: !!user && user.role === "admin", refetchInterval: 120000, refetchIntervalInBackground: false });
  const products = useQuery({ queryKey: ["products", { category: "All", search: "" }], queryFn: () => api.listProducts({ category: "All", search: "" }), enabled: !!user && user.role === "admin" });
  const applications = useQuery({ queryKey: ["seller-applications", user?.id], queryFn: () => api.listSellerApplications({ adminId: user!.id }), enabled: !!user && user.role === "admin", refetchInterval: 120000, refetchIntervalInBackground: false });
  const chatThreads = useQuery({ queryKey: ["admin-chats", user?.id], queryFn: () => api.adminChatThreads({ adminId: user!.id }), enabled: !!user && user.role === "admin", refetchInterval: 60000, refetchIntervalInBackground: false });
  const walletRequests = useQuery({ queryKey: ["admin-wallet", user?.id], queryFn: () => api.adminWalletRequests({ adminId: user!.id }), enabled: !!user && user.role === "admin", refetchInterval: 120000, refetchIntervalInBackground: false });
  const adminAccounts = useQuery({ queryKey: ["admin-accounts", user?.id], queryFn: () => api.listAdminAccounts({ adminId: user!.id }), enabled: !!user && user.role === "admin" });
  const resetRequests = useQuery({ queryKey: ["password-reset-requests", user?.id], queryFn: () => api.listPasswordResetRequests({ adminId: user!.id }), enabled: !!user && user.role === "admin" });
  const [resetPwDraft, setResetPwDraft] = useState<Record<number, { newPassword: string; confirmPassword: string }>>({});
  const [resetOpenId, setResetOpenId] = useState<number | null>(null);
  const [resetReqErr, setResetReqErr] = useState<string | null>(null);
  const [directPwOpen, setDirectPwOpen] = useState<number | null>(null);
  const [directPwDraft, setDirectPwDraft] = useState<Record<number, { newPassword: string; confirmPassword: string }>>({});
  const [directPwResult, setDirectPwResult] = useState<{ userId: number; ok: boolean; text: string } | null>(null);
  const [showTypedPw, setShowTypedPw] = useState(false);
  const [resetReqOk, setResetReqOk] = useState<string | null>(null);
  const [resetCopyMsg, setResetCopyMsg] = useState<string | null>(null);
  const sellerFinance = useQuery({ queryKey: ["seller-finance", user?.id, selectedSellerId], queryFn: () => api.getSellerFinance({ actorId: user!.id, sellerId: selectedSellerId! }), enabled: !!user && user.role === "admin" && selectedSellerId !== null });
  // Seller detail: this seller's orders (status control + reminder notice)
  const sellerOrdersAdmin = useQuery({ queryKey: ["admin-seller-orders", user?.id, selectedSellerId], queryFn: () => api.adminGetSellerOrders({ adminId: user!.id, sellerId: selectedSellerId! }), enabled: !!user && user.role === "admin" && selectedSellerId !== null });
  // Customer detail pages (seller + buyer) show ONE tidy section at a
  // time via these tabs — Personal Details / Orders / Products / Wallet /
  // Chat — instead of one long scattered page.
  type SellerDetailTab = "personal" | "orders" | "products" | "wallet" | "chat";
  type BuyerDetailTab = "personal" | "orders" | "chat";
  const [sellerTab, setSellerTab] = useState<SellerDetailTab>("personal");
  const [selectedBuyerId, setSelectedBuyerId] = useState<number | null>(null);
  const [buyerTab, setBuyerTab] = useState<BuyerDetailTab>("personal");
  // Admin → Orders is grouped BY SHOP first: the section opens on the
  // registered sellers' shops (shop/store name first, one row per
  // shop) and only a click opens that shop's own orders, so with many
  // shops no order can be mixed up with another shop's. ordersShowAll
  // is the optional flat "view all orders" list; the default flow is
  // by-shop.
  const [ordersShopKey, setOrdersShopKey] = useState<string | null>(null);
  const [ordersSearch, setOrdersSearch] = useState("");
  const [ordersShowAll, setOrdersShowAll] = useState(false);
  // Stat-card filter (Admin → Orders): clicking a top card shows only
  // that bucket's orders across all shops. null = no card filter (the
  // default by-shop list). Cleared by shop clicks, View all, and the
  // filtered view's own Back button, so the views can never stack.
  const [ordersCardFilter, setOrdersCardFilter] = useState<null | "pending" | "shipment" | "completed" | "new">(null);
  // Seller detail → Orders → Quick Send: one quantity box + one Send
  // Order button per product row. No customer form at all.
  const [quickQty, setQuickQty] = useState<Record<number, string>>({});
  const [quickConfirm, setQuickConfirm] = useState<{ productId: number; productName: string; qty: number; profitPercent: number; sellerName: string; unitPrice: number; total: number; profitTotal: number; sellerPays: number } | null>(null);
  const [quickProfit, setQuickProfit] = useState<Record<number, string>>({});
  const [quickErr, setQuickErr] = useState<string | null>(null);
  const [quickOk, setQuickOk] = useState<string | null>(null);
  useEffect(() => { if (!quickOk) return; const id = setTimeout(() => setQuickOk(null), 4000); return () => clearTimeout(id); }, [quickOk]);
  // Reminder notices (per order + one general notice per seller)
  const [noticeOpenOrderId, setNoticeOpenOrderId] = useState<number | null>(null);
  const [noticeDraft, setNoticeDraft] = useState<Record<number, string>>({});
  const [noticeGeneral, setNoticeGeneral] = useState("");
  const [showAllSellerOrders, setShowAllSellerOrders] = useState(false);
  const [noticeResult, setNoticeResult] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  useEffect(() => { if (!noticeResult?.ok) return; const id = setTimeout(() => setNoticeResult(null), 4000); return () => clearTimeout(id); }, [noticeResult]);
  const [noticeConfirm, setNoticeConfirm] = useState<{ sellerId: number; sellerName: string; message: string; orderId?: number | null; key?: string } | null>(null);
  // Approve / Return / Completed / Cancelled confirm — galti se click
  // par order complete/cancel na ho, pehle bottom panel mein confirm.
  const [orderActionConfirm, setOrderActionConfirm] = useState<{ orderId: number; sellerName: string; total: number; profit: number | null; action: "approve" | "return" | "status"; status?: (typeof ORDER_STATUSES)[number] } | null>(null);
  const [orderActionOk, setOrderActionOk] = useState<string | null>(null);
  useEffect(() => { if (!orderActionOk) return; const id = setTimeout(() => setOrderActionOk(null), 4000); return () => clearTimeout(id); }, [orderActionOk]);
  const [verifyMsg, setVerifyMsg] = useState<{ sellerId: number; ok: boolean; text: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  // One-click price refresh (Products section)
  const [priceResult, setPriceResult] = useState<ApiResponse<typeof api, "refreshCatalogPrices"> | null>(null);
  const [priceErr, setPriceErr] = useState<string | null>(null);
  const [bgenMode, setBgenMode] = useState<"add" | "target">("add");
  const [bgenValue, setBgenValue] = useState("");
  const [bgenResult, setBgenResult] = useState<ApiResponse<typeof api, "adminBulkGenerateProducts"> | null>(null);
  // One-click trusted import + kitchen photo fix (Products section)
  const [importResult, setImportResult] = useState<ApiResponse<typeof api, "adminImportTrustedProducts"> | null>(null);
  const [kitchenResult, setKitchenResult] = useState<ApiResponse<typeof api, "adminFixKitchenPhotos"> | null>(null);
  const [real180Result, setReal180Result] = useState<ApiResponse<typeof api, "adminImportReal180"> | null>(null);
  const [premium30Result, setPremium30Result] = useState<ApiResponse<typeof api, "adminImportPremium30"> | null>(null);
  const [priceFixResult, setPriceFixResult] = useState<ApiResponse<typeof api, "adminFixCatalogPrices"> | null>(null);
  const [prodSourceFilter, setProdSourceFilter] = useState<"all" | "curated" | "bulk">("all");
  // Theme & Design drafts (saved to settings on Apply)
  const [schemeDraft, setSchemeDraft] = useState<string | null>(null);
  const [layoutDraft, setLayoutDraft] = useState<string | null>(null);
  const [brandModeDraft, setBrandModeDraft] = useState<string | null>(null);
  const [designOk, setDesignOk] = useState<string | null>(null);
  const [designErr, setDesignErr] = useState<string | null>(null);
  // Storefront theme activation (Admin → Theme & Design cards below):
  // one click sets ONLY the theme column (scheme/layout/logo untouched).
  const [themeMsg, setThemeMsg] = useState<string | null>(null);
  const [themeErr, setThemeErr] = useState<string | null>(null);
  const activateTheme = useMutation({
    mutationFn: (theme: string) => api.adminSetStorefrontTheme({ adminId: user!.id, theme }),
    onSuccess: (r) => {
      if (!r.ok) { setThemeErr(r.error ?? "Failed."); setThemeMsg(null); return; }
      setThemeErr(null);
      setThemeMsg(t("theme.activatedOk"));
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => { setThemeErr(String(e)); setThemeMsg(null); },
  });
  const viewerDoc = useQuery({ queryKey: ["admin-doc-view", user?.id, viewer?.sellerId, viewer?.kind], queryFn: () => api.adminGetDocumentUrl({ adminId: user!.id, sellerId: viewer!.sellerId, kind: viewer!.kind }), enabled: !!viewer && !!user && user.role === "admin" });
  const viewerSignedUrl = useSignedBlobUrl(viewerDoc.data?.url ?? null, !!viewer);
  const bulkHistory = useQuery({ queryKey: ["bulk-profit-history", user?.id], queryFn: () => api.getBulkProfitHistory({ adminId: user!.id }), enabled: !!user && user.role === "admin" });
  // Seller Products list (every product sellers added to their stores)
  const sellerProductsList = useQuery({ queryKey: ["admin-seller-products", user?.id], queryFn: () => api.adminListSellerProducts({ adminId: user!.id }), enabled: !!user && user.role === "admin" });
  // External Products (Shop from Other Platforms): Admin add/edit/delete
  // + whole-section ON/OFF. Any real merchant URL can be pasted here —
  // including an Amazon product page; no Amazon API is needed.
  const [spSearch, setSpSearch] = useState("");
  const [walletSearch, setWalletSearch] = useState("");
  const [sellerSearch, setSellerSearch] = useState("");
  const [userSearch, setUserSearch] = useState("");
  // Search suggestion dropdowns: shown the moment the search box is clicked,
  // so the sellers/customers appear right there to pick from (no typing first).
  const [walletDrop, setWalletDrop] = useState(false);
  const [sellerDrop, setSellerDrop] = useState(false);
  const [userDrop, setUserDrop] = useState(false);
  const [spSellerFilter, setSpSellerFilter] = useState("all");
  // New Activity (customer orders / chats / wallet / tickets / resets)
  const activity = useQuery({ queryKey: ["admin-activity", user?.id], queryFn: () => api.adminActivityFeed({ adminId: user!.id }), enabled: !!user && user.role === "admin", refetchInterval: 120000, refetchIntervalInBackground: false });
  const [hideConfirmKey, setHideConfirmKey] = useState<string | null>(null);
  const [ticketDeleteId, setTicketDeleteId] = useState<number | null>(null);
  const [ticketDeleteMsg, setTicketDeleteMsg] = useState<string | null>(null);
  const [resetDeleteId, setResetDeleteId] = useState<number | null>(null);
  const [supportChatDeleteUser, setSupportChatDeleteUser] = useState<number | null>(null);
  const [supportTab, setSupportTab] = useState<"live" | "tickets" | "resets">("live");
  const [prodTab, setProdTab] = useState<"list" | "tools">("list");
  const [walletTab, setWalletTab] = useState<"wallets" | "requests">(() => { try { return new URLSearchParams(window.location.search).get("admin") === "wallet" ? "requests" : "wallets"; } catch { return "wallets"; } });
  const [walletReqFilter, setWalletReqFilter] = useState<"all" | "deposits" | "withdrawals">("all");

  const [editing, setEditing] = useState<Product | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [pform, setPform] = useState({ name: "", category: "Electronics", description: "", basePrice: "", oldPrice: "", profitPercent: "20", stock: "50" });
  const [sform, setSform] = useState({ storeName: "", supportWhatsapp: "", supportEmail: "", supportTelegram: "", supportPhone: "", operatingMarkets: "", businessName: "", businessAddress: "", businessRegNo: "", contactSectionEnabled: true, defaultProfitPercent: "20" });
  // Backup & restore (Settings section): full-store JSON export/import.
  // After a successful restore the admin session is gone (sessions are
  // not in the backup), so the message tells the Admin to sign in again
  // with the original admin account; no query invalidation here, or the
  // reload would hide the message before it is read.
  const [bkFile, setBkFile] = useState<File | null>(null);
  const [bkMsg, setBkMsg] = useState<string | null>(null);
  const [bkErr, setBkErr] = useState<string | null>(null);
  const exportBackup = useMutation({
    mutationFn: () => api.adminExportBackup({ adminId: user!.id }),
    onSuccess: (r) => {
      if (!r.ok) { setBkErr(r.error ?? t("bk.failed")); return; }
      const blob = new Blob([JSON.stringify(r)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sheinmart-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBkMsg(t("bk.downloaded").replace("{products}", String(r.counts?.products ?? 0)).replace("{users}", String(r.counts?.users ?? 0)).replace("{orders}", String(r.counts?.orders ?? 0)));
    },
    onError: (e) => setBkErr(String(e)),
  });
  const importBackup = useMutation({
    mutationFn: (data: any) => api.adminImportBackup({ adminId: user!.id, data }),
    onSuccess: (r) => {
      if (!r.ok) { setBkErr(r.error ?? t("bk.failed")); return; }
      setBkMsg(t("bk.restored").replace("{products}", String(r.imported?.products ?? 0)).replace("{users}", String(r.imported?.users ?? 0)).replace("{orders}", String(r.imported?.orders ?? 0)));
    },
    onError: (e) => setBkErr(String(e)),
  });
  const runRestore = async () => {
    setBkErr(null);
    setBkMsg(null);
    if (!bkFile) { setBkErr(t("bk.noFile")); return; }
    let parsed: any;
    try {
      parsed = JSON.parse(await bkFile.text());
    } catch {
      setBkErr(t("bk.badFile"));
      return;
    }
    if (!parsed || typeof parsed !== "object" || !parsed.tables) { setBkErr(t("bk.badFile")); return; }
    importBackup.mutate(parsed);
  };
  // Language & Prices (Settings section): per-language / per-currency ON/OFF
  const [lpForm, setLpForm] = useState({ langHindiEnabled: true, langArabicEnabled: true, currencyInrEnabled: true, currencyUsdEnabled: true, currencyUsdtEnabled: true });
  const [lpServerErr, setLpServerErr] = useState<string | null>(null);
  const [lpOk, setLpOk] = useState<string | null>(null);
  // Payment Methods (Settings section): UPI / Bank / USDT ON/OFF
  const [pmForm, setPmForm] = useState({ upiEnabled: true, bankEnabled: true, usdtEnabled: true });
  const [pmServerErr, setPmServerErr] = useState<string | null>(null);
  const [pmOk, setPmOk] = useState<string | null>(null);
  // Deposit Settings (Settings section): USDT address + network + ON/OFF
  const [depForm, setDepForm] = useState({ usdtDepositAddress: "", depositNetwork: "BEP20 (BNB Smart Chain)", localDepositNote: "" });
  const [depTouched, setDepTouched] = useState(false);
  const [depServerErr, setDepServerErr] = useState<string | null>(null);
  const [depOk, setDepOk] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<Record<number, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [openChatUser, setOpenChatUser] = useState<number | null>(null);
  const [chatSearch, setChatSearch] = useState("");
  const [chatFilter, setChatFilter] = useState<"all" | "awaiting">("all");
  const [chatDraft, setChatDraft] = useState("");
  const [chatPendingAtt, setChatPendingAtt] = useState<ChatAttachmentData | null>(null);
  const [chatAttErr, setChatAttErr] = useState<string | null>(null);
  async function pickSupportAttachment(f: File | null) {
    setChatAttErr(null);
    if (!f) return;
    const r = await readChatAttachment(f);
    if (!r.ok) { setChatAttErr(r.error); return; }
    setChatPendingAtt(r.att);
  }
  const openChat = useQuery({ queryKey: ["chat-messages", openChatUser], queryFn: () => api.listChatMessages({ userId: openChatUser! }), enabled: openChatUser !== null, refetchInterval: 20000, refetchIntervalInBackground: false });
  // Initialise the Settings forms from the saved settings ONCE per
  // Admin Panel visit. This must NOT re-run on every settings refetch:
  // saving one block (e.g. toggling Deposits OFF) invalidates the
  // settings query, and re-syncing then would silently wipe the
  // Admin's unsaved edits in the other blocks — the change they then
  // "saved" was the old value, so the platform never changed. The
  // AdminView remounts each time the Admin Panel is opened, so saved
  // values are still picked up fresh on the next visit.
  const formsInitRef = useRef(false);
  useEffect(() => { if (settings && !formsInitRef.current) { formsInitRef.current = true; setSform({ storeName: settings.storeName, supportWhatsapp: settings.supportWhatsapp, supportEmail: settings.supportEmail, supportTelegram: settings.supportTelegram ?? "", supportPhone: settings.supportPhone ?? "", operatingMarkets: settings.operatingMarkets ?? "", businessName: settings.businessName ?? "", businessAddress: settings.businessAddress ?? "", businessRegNo: settings.businessRegNo ?? "", contactSectionEnabled: settings.contactSectionEnabled ?? true, defaultProfitPercent: String(settings.defaultProfitPercent) }); setDepForm({ usdtDepositAddress: settings.usdtDepositAddress ?? "", depositNetwork: settings.depositNetwork ?? "BEP20 (BNB Smart Chain)", localDepositNote: (settings.localDepositNote ?? "").trim() ? settings.localDepositNote : t("dep.local") }); setLpForm({ langHindiEnabled: settings.langHindiEnabled ?? true, langArabicEnabled: settings.langArabicEnabled ?? true, currencyInrEnabled: settings.currencyInrEnabled ?? true, currencyUsdEnabled: settings.currencyUsdEnabled ?? true, currencyUsdtEnabled: settings.currencyUsdtEnabled ?? true }); setPmForm({ upiEnabled: settings.paymentUpiEnabled ?? true, bankEnabled: settings.paymentBankEnabled ?? true, usdtEnabled: settings.paymentUsdtEnabled ?? true }); } }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidateAdmin = () => { queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); queryClient.invalidateQueries({ queryKey: ["seller-applications"] }); queryClient.invalidateQueries({ queryKey: ["admin-wallet"] }); queryClient.invalidateQueries({ queryKey: ["seller-finance"] }); queryClient.invalidateQueries({ queryKey: ["wallet"] }); };
  const upsert = useMutation({ mutationFn: () => api.adminUpsertProduct({ adminId: user!.id, id: editing?.id ?? null, name: pform.name, category: pform.category, description: pform.description, basePrice: parseInt(pform.basePrice, 10) || 0, oldPrice: pform.oldPrice ? parseInt(pform.oldPrice, 10) : null, profitPercent: parseInt(pform.profitPercent, 10) || 0, stock: parseInt(pform.stock, 10) || 0, imageAsset: editing?.imageAsset ?? null }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["products"] }); setShowForm(false); setEditing(null); } });
  const delProduct = useMutation({ mutationFn: (productId: number) => api.adminDeleteProduct({ adminId: user!.id, productId }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["products"] }) });
  const markSeen = useMutation({ mutationFn: (a: { kind: string; refId: number }) => api.adminMarkActivitySeen({ adminId: user!.id, kind: a.kind, refId: a.refId }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-activity"] }) });
  const dismissActivity = useMutation({ mutationFn: (a: { kind: string; refId: number }) => api.adminDismissActivity({ adminId: user!.id, kind: a.kind, refId: a.refId }), onSuccess: () => { setHideConfirmKey(null); queryClient.invalidateQueries({ queryKey: ["admin-activity"] }); } });
  const deleteTicket = useMutation({ mutationFn: (ticketId: number) => api.adminDeleteTicket({ adminId: user!.id, ticketId }), onSuccess: (r) => { if (!r.ok) { setTicketDeleteMsg(r.error ?? "Failed."); return; } setTicketDeleteMsg(t("adm.ticketDeletedOk")); setTicketDeleteId(null); queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); queryClient.invalidateQueries({ queryKey: ["admin-activity"] }); }, onError: (e) => setTicketDeleteMsg(String(e)) });
  const deleteResetReq = useMutation({ mutationFn: (requestId: number) => api.adminDeletePasswordResetRequest({ adminId: user!.id, requestId }), onSuccess: (r) => { if (!r.ok) { setResetReqErr(r.error ?? "Failed."); return; } setResetReqOk(t("adm.resetDeletedOk")); setResetDeleteId(null); queryClient.invalidateQueries({ queryKey: ["password-reset-requests"] }); queryClient.invalidateQueries({ queryKey: ["admin-activity"] }); }, onError: (e) => setResetReqErr(String(e)) });
  const deleteChatThread = useMutation({ mutationFn: (uid: number) => api.adminDeleteChatThread({ adminId: user!.id, userId: uid }), onSuccess: (r) => { if (!r.ok) return; setSupportChatDeleteUser(null); setOpenChatUser(null); queryClient.invalidateQueries({ queryKey: ["chat-messages"] }); queryClient.invalidateQueries({ queryKey: ["admin-chats"] }); queryClient.invalidateQueries({ queryKey: ["admin-activity"] }); } });
  const setStatus = useMutation({ mutationFn: (args: { orderId: number; status: (typeof ORDER_STATUSES)[number] }) => api.updateOrderStatus({ adminId: user!.id, ...args }), onSuccess: (r, args) => { if (r && r.ok === false) { setReviewErr(r.error ?? "Failed."); return; } setReviewErr(null); setOrderActionConfirm(null); if (args.status === "Delivered" || args.status === "Cancelled") setOrderActionOk(`Order #${args.orderId} marked ${args.status}.`); queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); queryClient.invalidateQueries({ queryKey: ["admin-seller-orders"] }); queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] }); queryClient.invalidateQueries({ queryKey: ["buyer-orders"] }); queryClient.invalidateQueries({ queryKey: ["seller-finance"] }); queryClient.invalidateQueries({ queryKey: ["wallet"] }); markSeen.mutate({ kind: "order", refId: args.orderId }); }, onError: (e) => setReviewErr(String(e)) });
  // Shipment review: Approve completes a shipped order (seller is
  // notified); Return sends it back to the seller's Pending.
  const [reviewErr, setReviewErr] = useState<string | null>(null);
  const reviewShip = useMutation({
    mutationFn: (args: { orderId: number; decision: "approve" | "return" }) => api.adminReviewShippedOrder({ adminId: user!.id, ...args }),
    onSuccess: (r, args) => {
      if (!r.ok) { setReviewErr(r.error ?? "Failed."); return; }
      setReviewErr(null);
      setOrderActionConfirm(null);
      setOrderActionOk(args.decision === "approve" ? `Order #${args.orderId} approved and completed.` : `Order #${args.orderId} returned to Pending.`);
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      queryClient.invalidateQueries({ queryKey: ["admin-seller-orders"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-orders"] });
      queryClient.invalidateQueries({ queryKey: ["seller-finance"] });
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
      markSeen.mutate({ kind: "order", refId: args.orderId });
    },
    onError: (e) => setReviewErr(String(e)),
  });
  // Payment verification gate (prepaid buyer orders): Verify releases
  // the order to the seller's normal flow; Reject cancels it, restores
  // stock and tells the buyer the written reason.
  const [payGateErr, setPayGateErr] = useState<string | null>(null);
  const [payRejectDraft, setPayRejectDraft] = useState<Record<number, string>>({});
  const reviewPayment = useMutation({
    mutationFn: (args: { orderId: number; decision: "verify" | "reject"; reason?: string }) => api.adminReviewOrderPayment({ adminId: user!.id, ...args }),
    onSuccess: (r, args) => {
      if (!r.ok) { setPayGateErr(r.error ?? "Failed."); return; }
      setPayGateErr(null);
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      queryClient.invalidateQueries({ queryKey: ["admin-seller-orders"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-orders"] });
      queryClient.invalidateQueries({ queryKey: ["seller-finance"] });
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      queryClient.invalidateQueries({ queryKey: ["seller-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["chat-messages"] });
      markSeen.mutate({ kind: "order", refId: args.orderId });
    },
    onError: (e) => setPayGateErr(String(e)),
  });
  // The Verify / Reject panel for ONE order still behind the payment
  // gate. Used by the Admin Orders rows and the buyer detail's Orders
  // tab, so the gate works identically everywhere the order appears.
  const renderPaymentGate = (o: Order) => (
    <div className="mt-2 rounded-xl bg-[var(--amber-bg)] px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
      <p className="text-xs font-bold text-[var(--text)]">{t("paygate.title")}</p>
      <p className="mt-0.5 text-xs text-[var(--dim)]">{t("paygate.adminNote")}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" aria-label={`Verify payment for order ${o.id}`} disabled={reviewPayment.isPending} onClick={() => reviewPayment.mutate({ orderId: o.id, decision: "verify" })} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">✓ {t("paygate.verifyBtn")}</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">{["Payment proof is not clear. Please upload a clear screenshot.", "The amount does not match the payment proof.", "Transaction details could not be verified. Please check and submit again."].map((q) => <button key={q} type="button" onClick={() => setPayRejectDraft({ ...payRejectDraft, [o.id]: q })} className="rounded-full border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700">{q}</button>)}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={payRejectDraft[o.id] ?? ""}
          onChange={(e) => setPayRejectDraft({ ...payRejectDraft, [o.id]: e.target.value })}
          placeholder={t("paygate.reasonPh")}
          aria-label={`Rejection reason for order ${o.id}`}
          className={inputCls + " min-w-0 flex-1"}
        />
        <button type="button" aria-label={`Reject payment for order ${o.id}`} disabled={reviewPayment.isPending || !(payRejectDraft[o.id] ?? "").trim()} onClick={() => reviewPayment.mutate({ orderId: o.id, decision: "reject", reason: (payRejectDraft[o.id] ?? "").trim() })} className="shrink-0 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">✕ {t("paygate.rejectBtn")}</button>
      </div>
      {payGateErr && <p role="alert" className="mt-2 text-xs font-semibold text-rose-600">⚠ {payGateErr}</p>}
    </div>
  );
  const refreshPrices = useMutation({
    mutationFn: () => api.refreshCatalogPrices({ adminId: user!.id }),
    onSuccess: (r) => {
      if (!r.ok) { setPriceErr(r.error ?? "Price refresh failed."); setPriceResult(null); return; }
      setPriceErr(null);
      setPriceResult(r);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (e) => { setPriceErr(String(e)); setPriceResult(null); },
  });
  const bulkGen = useMutation({
    mutationFn: () => api.adminBulkGenerateProducts({ adminId: user!.id, mode: bgenMode, value: parseInt(bgenValue, 10) || 0 }),
    onSuccess: (r) => {
      setBgenResult(r);
      if (r.ok) {
        queryClient.invalidateQueries({ queryKey: ["products"] });
        queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      }
    },
    onError: (e) => setBgenResult({ ok: false, error: String(e), added: 0, totalNow: products.data?.products.length ?? 0, perCategory: [] }),
  });
  const importTrusted = useMutation({
    mutationFn: () => api.adminImportTrustedProducts({ adminId: user!.id }),
    onSuccess: (r) => {
      setImportResult(r);
      if (r.ok) {
        queryClient.invalidateQueries({ queryKey: ["products"] });
        queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      }
    },
    onError: (e) => setImportResult({ ok: false, error: String(e), inserted: 0, skipped: 0, totalNow: products.data?.products.length ?? 0 }),
  });
  const fixKitchen = useMutation({
    mutationFn: () => api.adminFixKitchenPhotos({ adminId: user!.id }),
    onSuccess: (r) => {
      setKitchenResult(r);
      if (r.ok) {
        queryClient.invalidateQueries({ queryKey: ["products"] });
      }
    },
    onError: (e) => setKitchenResult({ ok: false, error: String(e), updated: 0, missing: 0 }),
  });
  const importReal180 = useMutation({
    mutationFn: () => api.adminImportReal180({ adminId: user!.id }),
    onSuccess: (r) => {
      setReal180Result(r);
      if (r.ok) {
        queryClient.invalidateQueries({ queryKey: ["products"] });
        queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      }
    },
    onError: (e) => setReal180Result({ ok: false, error: String(e), inserted: 0, skipped: 0, totalNow: products.data?.products.length ?? 0 }),
  });
  const importPremium30 = useMutation({
    mutationFn: () => api.adminImportPremium30({ adminId: user!.id }),
    onSuccess: (r) => { setPremium30Result(r); if (r.ok) { queryClient.invalidateQueries({ queryKey: ["products"] }); queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); } },
    onError: (e) => setPremium30Result({ ok: false, error: String(e), inserted: 0, skipped: 0, totalNow: products.data?.products.length ?? 0 }),
  });
  const fixPrices = useMutation({
    mutationFn: () => api.adminFixCatalogPrices({ adminId: user!.id }),
    onSuccess: (r) => { setPriceFixResult(r); if (r.ok) queryClient.invalidateQueries({ queryKey: ["products"] }); },
    onError: (e) => setPriceFixResult({ ok: false, error: String(e), updated: 0 }),
  });
  const quickSend = useMutation({
    mutationFn: (args: { productId: number; qty: number; profitPercent: number }) => api.adminQuickSendSellerOrder({
      adminId: user!.id,
      sellerId: selectedSellerId!,
      productId: args.productId,
      qty: args.qty,
      profitPercent: args.profitPercent,
    }),
    onSuccess: (r) => {
      setQuickConfirm(null); if (!r.ok) { setQuickErr(r.error ?? "Failed."); setQuickOk(null); return; }
      setQuickErr(null);
      setQuickOk(`${t("qs.sentOk")}${r.orderId} · ${fmt(r.total)}`);
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      queryClient.invalidateQueries({ queryKey: ["admin-seller-orders"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["seller-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["seller-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["seller-finance"] });
      queryClient.invalidateQueries({ queryKey: ["admin-activity"] });
    },
    onError: (e) => { setQuickConfirm(null); setQuickErr(String(e)); },
  });
  const sendNotice = useMutation({
    mutationFn: (args: { sellerId: number; orderId: number | null; message: string; key: string }) => api.adminSendSellerNotice({ adminId: user!.id, sellerId: args.sellerId, orderId: args.orderId, message: args.message }),
    onSuccess: (r, args) => {
      if (!r.ok) { setNoticeResult({ key: args.key, ok: false, text: r.error ?? "Failed." }); return; }
      setNoticeResult({ key: args.key, ok: true, text: args.orderId !== null ? `Notice sent successfully for Order #${args.orderId}.` : "Notice sent successfully to the seller." }); setNoticeConfirm(null);
      if (args.orderId !== null) { setNoticeOpenOrderId(null); setNoticeDraft({ ...noticeDraft, [args.orderId]: "" }); }
      else setNoticeGeneral("");
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (e, args) => setNoticeResult({ key: args.key, ok: false, text: String(e) }),
  });
  const saveDesign = useMutation({
    mutationFn: () => api.updateStoreDesign({ adminId: user!.id, colorScheme: (schemeDraft ?? settings?.colorScheme ?? "navy") as "navy" | "emerald" | "royal" | "charcoal" | "teal" | "crimson" | "sunset" | "rose" | "midnight", layoutDesign: (layoutDraft ?? settings?.layoutDesign ?? "classic") as "classic" | "menu" | "topsearch" | "minimal" | "wide", headerBrandMode: (brandModeDraft ?? settings?.headerBrandMode ?? "both") as "both" | "logo" | "text" }),
    onSuccess: (r) => {
      if (!r.ok) { setDesignErr(r.error ?? "Failed."); setDesignOk(null); return; }
      setDesignErr(null);
      setDesignOk(t("theme.savedOk"));
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => { setDesignErr(String(e)); setDesignOk(null); },
  });
  // Header logo (Admin → Theme & Design): an uploaded image or a
  // pasted image URL, shown in the header (and the sign-in brand
  // header) for every visitor. Uploaded image wins over a URL;
  // removing restores the built-in text brand.
  const [logoUrlDraft, setLogoUrlDraft] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoMsg, setLogoMsg] = useState<string | null>(null);
  const [logoErr, setLogoErr] = useState<string | null>(null);
  const saveLogo = useMutation({
    mutationFn: (v: { mode: "upload" | "url" | "remove"; dataBase64?: string; fileName?: string; contentType?: string; imageUrl?: string }) =>
      api.adminSetHeaderLogo({ adminId: user.id, ...v }),
    onSuccess: (r, v) => {
      if (!r.ok) { setLogoErr(r.error ?? t("theme.logoFailed")); setLogoMsg(null); return; }
      setLogoErr(null);
      setLogoMsg(t(v.mode === "remove" ? "theme.logoRemoved" : "theme.logoSaved"));
      setLogoUrlDraft("");
      setLogoFile(null);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: () => { setLogoErr(t("theme.logoFailed")); setLogoMsg(null); },
  });
  async function uploadLogoFile() {
    if (!logoFile) return;
    const okTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"];
    if (!okTypes.includes(logoFile.type)) { setLogoErr(t("theme.logoTypeErr")); return; }
    if (logoFile.size === 0) { setLogoErr(t("theme.logoEmptyErr")); return; }
    if (logoFile.size > 3 * 1024 * 1024) { setLogoErr(t("theme.logoSizeErr")); return; }
    setLogoErr(null); setLogoMsg(null);
    try {
      const enc = await fileToBase64(logoFile);
      saveLogo.mutate({ mode: "upload", dataBase64: enc.dataBase64, fileName: logoFile.name, contentType: enc.mimeType || logoFile.type });
    } catch { setLogoErr(t("theme.logoReadErr")); }
  }
  const saveSettings = useMutation({ mutationFn: () => api.updateSettings({ userId: user!.id, storeName: sform.storeName, supportWhatsapp: sform.supportWhatsapp, supportEmail: sform.supportEmail, supportTelegram: sform.supportTelegram, supportPhone: sform.supportPhone, operatingMarkets: sform.operatingMarkets, businessName: sform.businessName, businessAddress: sform.businessAddress, businessRegNo: sform.businessRegNo, contactSectionEnabled: sform.contactSectionEnabled, defaultProfitPercent: parseInt(sform.defaultProfitPercent, 10) || 20 }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings"] }) });
  const saveDepositSettings = useMutation({
    // An untouched (or cleared) Local Deposit Note is saved as "" so the
    // seller deposit page falls back to the built-in default line in the
    // seller's own language; any edited wording is saved exactly as typed.
    mutationFn: () => {
      const note = depForm.localDepositNote.trim();
      const isDefault = note === t("dep.local") || note === "For a local deposit, please contact Customer Service to get the local account number.";
      return api.updateDepositSettings({ adminId: user!.id, usdtDepositAddress: depForm.usdtDepositAddress, depositNetwork: depForm.depositNetwork, localDepositNote: isDefault ? "" : note });
    },
    onSuccess: (r) => {
      if (!r.ok) { setDepServerErr(r.error ?? "Failed."); setDepOk(null); return; }
      setDepServerErr(null);
      setDepOk(t("dep.saved"));
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => { setDepServerErr(String(e)); setDepOk(null); },
  });
  const saveLangPrices = useMutation({
    mutationFn: () => api.updateLanguagePriceSettings({ adminId: user!.id, ...lpForm }),
    onSuccess: (r) => {
      if (!r.ok) { setLpServerErr(r.error ?? "Failed."); setLpOk(null); return; }
      setLpServerErr(null);
      // Written proof of exactly what the save did: name the languages
      // and currencies visitors will now see in the pickers.
      const langs = [t("lp.english"), lpForm.langHindiEnabled ? t("lp.hindi") : null, lpForm.langArabicEnabled ? t("lp.arabic") : null].filter(Boolean).join(" · ");
      const curs = [lpForm.currencyInrEnabled ? "₹ INR" : null, lpForm.currencyUsdEnabled ? "$ USD" : null, lpForm.currencyUsdtEnabled ? "USDT" : null].filter(Boolean).join(" · ");
      setLpOk(`${t("lp.savedVisitors")} ${langs} — ${t("lp.pricesIn")} ${curs}`);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => { setLpServerErr(String(e)); setLpOk(null); },
  });
  const savePaymentMethods = useMutation({
    mutationFn: () => api.updatePaymentMethods({ adminId: user!.id, ...pmForm }),
    onSuccess: (r) => {
      if (!r.ok) { setPmServerErr(r.error ?? "Failed."); setPmOk(null); return; }
      setPmServerErr(null);
      setPmOk(t("pm.saved"));
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => { setPmServerErr(String(e)); setPmOk(null); },
  });
  const toggleDeposits = useMutation({
    mutationFn: (enabled: boolean) => api.setDepositsEnabled({ adminId: user!.id, enabled }),
    onSuccess: (r) => {
      if (!r.ok) { setDepServerErr(r.error ?? "Failed."); return; }
      setDepServerErr(null);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => setDepServerErr(String(e)),
  });
  const reply = useMutation({ mutationFn: (ticketId: number) => api.replyTicket({ adminId: user!.id, ticketId, reply: replyDraft[ticketId] ?? "", status: "Answered" }), onSuccess: (_r, ticketId) => { queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); markSeen.mutate({ kind: "ticket", refId: ticketId }); } });
  const review = useMutation({ mutationFn: (args: { sellerId: number; decision: "approved" | "rejected" }) => api.reviewSeller({ adminId: user!.id, ...args }), onSuccess: () => { invalidateAdmin(); setReviewConfirm(null); } });
  const reviewDetail = useMutation({
    mutationFn: (args: { sellerId: number; decision: "approved" | "rejected"; reason?: string }) => api.reviewSeller({ adminId: user!.id, ...args }),
    onSuccess: (_res, args) => {
      invalidateAdmin();
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
      setVerifyMsg({ sellerId: args.sellerId, ok: true, text: args.decision === "approved" ? t("adm.verifyOk") : t("adm.rejectOk") });
      setRejectReason("");
      setReviewConfirm(null);
    },
    onError: (e) => setVerifyMsg({ sellerId: selectedSellerId ?? 0, ok: false, text: String((e as Error).message ?? e) }),
  });
  const freezeAction = useMutation({
    mutationFn: async (c: NonNullable<typeof freezeConfirm>) => {
      if (c.mode === "freeze" || c.mode === "unfreeze") return api.adminSetSellerFreeze({ adminId: user!.id, sellerId: c.sellerId, frozen: c.mode === "freeze", reason: c.reason.trim() || undefined });
      return api.adminSetFreezeTimer({ adminId: user!.id, sellerId: c.sellerId, orderId: c.orderId ?? null, hours: c.mode === "cancelTimer" ? 0 : Math.max(0.25, parseFloat(c.hours) || 24), reason: c.reason.trim() || undefined });
    },
    onSuccess: (r, c) => {
      if (!r.ok) { setFreezeMsg({ ok: false, text: r.error ?? "Failed." }); return; }
      invalidateAdmin();
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
      setFreezeMsg({ ok: true, text: c.mode === "freeze" ? t("freeze.doneFrozen") : c.mode === "unfreeze" ? t("freeze.doneUnfrozen") : c.mode === "timer" ? t("freeze.doneTimer") : t("freeze.doneCancelTimer") });
      setFreezeConfirm(null);
      window.setTimeout(() => setFreezeMsg(null), 6000);
    },
    onError: (e) => setFreezeMsg({ ok: false, text: String((e as Error).message ?? e) }),
  });
  const deletePendingDeposits = useMutation({ mutationFn: () => api.adminDeletePendingDeposits({ adminId: user!.id }), onSuccess: () => invalidateAdmin() });
  const reviewWallet = useMutation({ mutationFn: (args: { txId: number; decision: "approve" | "reject"; reason?: string }) => api.reviewWalletRequest({ adminId: user!.id, ...args }), onSuccess: (_r, args) => { invalidateAdmin(); markSeen.mutate({ kind: "wallet", refId: args.txId }); setRejectTargetId(null); setRejectReasonText(""); } });
  const editDepositAmount = useMutation({
    mutationFn: (args: { txId: number; amountInr: number }) => api.adminUpdatePendingDepositAmount({ adminId: user!.id, ...args }),
    onSuccess: (r) => {
      if (!r.ok) { setEditDepErr(r.error ?? "Amount could not be updated."); return; }
      invalidateAdmin(); setEditDepId(null); setEditDepConfirm(false); setEditDepErr(null);
      setEditDepOk(`Deposit amount updated: ${fmtExact(r.oldAmount)} → ${fmtExact(r.newAmount)}. Approve will add the new amount.`);
      window.setTimeout(() => setEditDepOk(null), 5000);
    },
    onError: (e) => setEditDepErr(String((e as Error).message ?? e)),
  });
  // Edit-amount panel for ONE pending deposit (screenshot amount may
  // differ from what the seller typed). Inline $ input -> bottom
  // confirm old -> new + seller -> save; Approve then uses new amount.
  function renderEditDeposit(r: WalletRequest) {
    if (r.status !== "pending" || r.type !== "deposit") return null;
    if (editDepId !== r.id) return <button type="button" aria-label={`Edit deposit amount ${r.id}`} disabled={editDepositAmount.isPending} onClick={(e) => { e.stopPropagation(); setEditDepId(r.id); setEditDepAmount((r.amount / USD_RATE).toFixed(2)); setEditDepConfirm(false); setEditDepErr(null); setEditDepOk(null); }} className="rounded-lg border border-[var(--gold)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--text)] disabled:opacity-50">✎ Edit amount</button>;
    const usd = parseFloat(editDepAmount); const inr = Number.isFinite(usd) ? Math.round(usd * USD_RATE) : 0; const valid = inr > 0 && inr !== r.amount;
    return (<>
      <div onClick={(e) => e.stopPropagation()} className="mt-2 w-full rounded-xl border border-[var(--gold)] bg-[var(--surface-alt)] p-3">
        <p className="text-sm font-bold text-[var(--text)]">Edit deposit amount — screenshot ke hisab se</p>
        <label className="mt-2 flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">New amount $
          <input type="number" min="0.01" step="0.01" inputMode="decimal" value={editDepAmount} onChange={(e) => { setEditDepAmount(e.target.value); setEditDepErr(null); }} className="w-32 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)]" aria-label="New deposit amount in dollars" />
        </label>
        {editDepErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {editDepErr}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={!valid || editDepositAmount.isPending} onClick={() => setEditDepConfirm(true)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">Save amount</button>
          <button type="button" disabled={editDepositAmount.isPending} onClick={() => { setEditDepId(null); setEditDepErr(null); }} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--text)]">Cancel</button>
        </div>
      </div>
      {editDepConfirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !editDepositAmount.isPending && setEditDepConfirm(false)}>
          <div role="alertdialog" aria-modal="true" aria-label="Confirm deposit amount change" className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="font-display text-base font-extrabold text-[var(--text)]">Change deposit amount?</p>
            <p className="mt-1 text-sm text-[var(--dim)]">{r.storeName ?? r.sellerName} · {r.sellerName}</p>
            <p className="mt-2 text-sm font-bold text-[var(--text)]">{fmtExact(r.amount)} → {fmtExact(inr)}</p>
            <p className="mt-1 text-xs text-[var(--dim)]">Approve karne par naya amount wallet mein add hoga. Seller ko notice bhi jayega.</p>
            {editDepErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {editDepErr}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!valid || editDepositAmount.isPending} onClick={() => editDepositAmount.mutate({ txId: r.id, amountInr: inr })} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{editDepositAmount.isPending ? "Saving…" : "Confirm Save"}</button>
              <button type="button" disabled={editDepositAmount.isPending} onClick={() => setEditDepConfirm(false)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--text)]">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </>);
  }
  const sendChat = useMutation({ mutationFn: () => api.adminReplyChat({ adminId: user!.id, userId: openChatUser!, message: chatDraft, ...(chatPendingAtt ? { attachment: chatPendingAtt } : {}) }), onSuccess: (r) => { if (!r.ok) { setChatAttErr(r.error ?? "The reply could not be sent. Please try again."); return; } setChatDraft(""); setChatPendingAtt(null); setChatAttErr(null); queryClient.invalidateQueries({ queryKey: ["chat-messages"] }); queryClient.invalidateQueries({ queryKey: ["admin-chats"] }); }, onError: (e) => setChatAttErr(String(e)) });
  // Opening a customer's chat thread in Support marks that chat seen.
  useEffect(() => { if (openChatUser !== null) markSeen.mutate({ kind: "chat", refId: openChatUser }); }, [openChatUser]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opening a chat thread in Admin → Support: once its messages have
  // loaded, bring the expanded thread directly into view (latest
  // messages at the bottom of the thread box) and focus the reply
  // input — never leave the Admin scrolled away from the conversation.
  const threadPanelRef = useRef<HTMLDivElement | null>(null);
  const threadListRef = useRef<HTMLDivElement | null>(null);
  const threadInputRef = useRef<HTMLInputElement | null>(null);
  const threadFocusedForRef = useRef<number | null>(null);
  useEffect(() => {
    const list = threadListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [openChat.data?.messages.length]);
  useEffect(() => {
    if (openChatUser === null) { threadFocusedForRef.current = null; return; }
    if (openChat.isPending) return;
    if (threadFocusedForRef.current === openChatUser) return;
    threadFocusedForRef.current = openChatUser;
    const timer = window.setTimeout(() => {
      threadPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      const list = threadListRef.current;
      if (list) list.scrollTop = list.scrollHeight;
      threadInputRef.current?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openChatUser, openChat.isPending]);
  const credit = useMutation({ mutationFn: () => api.adminCreditSeller({ adminId: user!.id, sellerId: selectedSellerId!, amountInr: toInr(parseFloat(creditAmount) || 0, currency), note: creditNote || undefined }), onSuccess: (r) => { if (!r.ok) { setCreditErr(r.error ?? "Failed."); return; } setCreditOk(`${t("adm.addAmountOk")} ${fmtExact(r.newBalance)}`); setCreditErr(null); setCreditAmount(""); invalidateAdmin(); }, onError: (e) => setCreditErr(String(e)) });
  const payWithdraw = useMutation({
    mutationFn: (args: { txId: number; paymentReference?: string }) => api.adminPayWithdrawal({ adminId: user!.id, txId: args.txId, paymentReference: args.paymentReference || undefined }),
    onSuccess: (r, args) => {
      if (!r.ok) { setPayErr(r.error ?? "Payment failed."); return; }
      setPayErr(null);
      setPayOk(`${t("wp.paidOk")} ${fmtExact(r.newBalance)}`);
      setPayTargetId(null);
      setPayRef("");
      invalidateAdmin();
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
      markSeen.mutate({ kind: "wallet", refId: args.txId });
    },
    onError: (e) => setPayErr(String(e)),
  });
  const adminWithdraw = useMutation({
    mutationFn: () => api.adminDirectWithdraw({ adminId: user!.id, sellerId: selectedSellerId!, amountInr: toInr(parseFloat(awAmount) || 0, currency), note: awNote || undefined }),
    onSuccess: (r) => {
      if (!r.ok) { setAwErr(r.error ?? "Withdrawal failed."); return; }
      setAwErr(null);
      setAwOk(`${t("wp.withdrawnOk")} ${fmtExact(r.newBalance)}`);
      setAwAmount("");
      setAwNote("");
      setAwReview(false);
      invalidateAdmin();
      queryClient.invalidateQueries({ queryKey: ["seller-notices"] });
    },
    onError: (e) => setAwErr(String(e)),
  });
  const deleteAccount = useMutation({ mutationFn: () => api.adminDeleteAccount({ adminId: user!.id, userId: deleteTarget!.id }), onSuccess: (r) => { if (!r.ok) { setDeleteMsg(r.error ?? "Delete failed."); return; } setDeleteMsg(r.role === "seller" ? t("del.doneSeller") : t("del.doneBuyer")); if (deleteTarget?.role === "seller" && selectedSellerId === deleteTarget.id) setSelectedSellerId(null); if (deleteTarget?.role === "buyer" && selectedBuyerId === deleteTarget.id) setSelectedBuyerId(null); setDeleteTarget(null); invalidateAdmin(); }, onError: (e) => setDeleteMsg(String(e)) });
  const invalidateAdminAccounts = () => { queryClient.invalidateQueries({ queryKey: ["admin-accounts"] }); queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); };
  type AdmErr = { key: string; label: string; msg: string };
  function depFormatWarning(address: string, network: string): string | null {
    const addr = address.trim();
    const net = network.trim().toUpperCase();
    if ((net.includes("BEP20") || net.includes("BSC") || net.includes("BNB")) && addr && !/^0x[0-9a-fA-F]{40}$/.test(addr)) return t("dep.warnBep20");
    if (net.includes("TRC20") && addr && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr)) return t("dep.warnTrc20");
    return null;
  }
  function depErrors(): AdmErr[] {
    const e: AdmErr[] = [];
    const addr = depForm.usdtDepositAddress.trim();
    if (!addr) e.push({ key: "usdtDepositAddress", label: t("dep.addressField"), msg: t("dep.val.addressMissing") });
    else if (!/^[A-Za-z0-9]{26,64}$/.test(addr)) e.push({ key: "usdtDepositAddress", label: t("dep.addressField"), msg: t("dep.val.addressWrong") });
    if (!depForm.depositNetwork.trim()) e.push({ key: "depositNetwork", label: t("dep.networkField"), msg: t("dep.val.networkMissing") });
    return e;
  }
  function gmailErrors(): AdmErr[] { const e: AdmErr[] = []; const em = gmailForm.newEmail.trim(); if (!em) e.push({ key: "newEmail", label: t("adm.newGmail"), msg: t("adm.val.newGmailMissing") }); else if (!isEmailOk(em)) e.push({ key: "newEmail", label: t("adm.newGmail"), msg: t("adm.val.newGmailWrong") }); if (!gmailForm.currentPassword) e.push({ key: "currentPassword", label: t("adm.currentPassword"), msg: t("adm.val.currentPwMissing") }); return e; }
  function pwErrors(): AdmErr[] { const e: AdmErr[] = []; if (!pwForm.currentPassword) e.push({ key: "currentPassword", label: t("adm.currentPassword"), msg: t("adm.val.currentPwMissing") }); if (!pwForm.newPassword) e.push({ key: "newPassword", label: t("adm.newPassword"), msg: t("adm.val.newPwMissing") }); else if (pwForm.newPassword.length < 8) e.push({ key: "newPassword", label: t("adm.newPassword"), msg: t("adm.val.newPwShort") }); if (pwForm.confirmPassword !== pwForm.newPassword) e.push({ key: "confirmPassword", label: t("adm.confirmPassword"), msg: t("adm.val.confirmMismatch") }); return e; }
  function addAdminErrors(): AdmErr[] { const e: AdmErr[] = []; if (addAdminForm.name.trim().length < 2) e.push({ key: "name", label: t("adm.newAdminName"), msg: t("adm.val.adminNameMissing") }); const em = addAdminForm.email.trim(); if (!em) e.push({ key: "email", label: t("adm.newAdminGmail"), msg: t("adm.val.adminGmailMissing") }); else if (!isEmailOk(em)) e.push({ key: "email", label: t("adm.newAdminGmail"), msg: t("adm.val.adminGmailWrong") }); if (!addAdminForm.password) e.push({ key: "password", label: t("adm.newAdminPassword"), msg: t("adm.val.adminPwMissing") }); else if (addAdminForm.password.length < 8) e.push({ key: "password", label: t("adm.newAdminPassword"), msg: t("adm.val.newPwShort") }); if (addAdminForm.confirmPassword !== addAdminForm.password) e.push({ key: "confirmPassword", label: t("adm.confirmAdminPassword"), msg: t("adm.val.confirmMismatch") }); if (!addAdminForm.creatorPassword) e.push({ key: "creatorPassword", label: t("adm.creatorPassword"), msg: t("adm.val.currentPwMissing") }); return e; }
  function resetErrors(): AdmErr[] { const e: AdmErr[] = []; if (!resetForm.newPassword) e.push({ key: "newPassword", label: t("adm.newPassword"), msg: t("adm.val.newPwMissing") }); else if (resetForm.newPassword.length < 8) e.push({ key: "newPassword", label: t("adm.newPassword"), msg: t("adm.val.newPwShort") }); if (resetForm.confirmPassword !== resetForm.newPassword) e.push({ key: "confirmPassword", label: t("adm.confirmPassword"), msg: t("adm.val.confirmMismatch") }); if (!resetForm.actorPassword) e.push({ key: "actorPassword", label: t("adm.yourPwAuthorize"), msg: t("adm.val.actorPwMissing") }); return e; }
  function bulkErrors(): AdmErr[] {
    const e: AdmErr[] = [];
    const parseN = (v: string) => { const n = parseInt(v, 10); return v.trim() === "" || Number.isNaN(n) ? null : n; };
    if (bulkScopeType === "category" && !bulkCategory) e.push({ key: "bulkCategory", label: t("bulk.category"), msg: t("bulk.val.categoryMissing") });
    if (bulkScopeType === "price_range") {
      const mn = parseN(bulkMinPrice); const mx = parseN(bulkMaxPrice);
      if (mn === null) e.push({ key: "bulkMinPrice", label: t("bulk.minPrice"), msg: t("bulk.val.priceMinMissing") });
      if (mx === null) e.push({ key: "bulkMaxPrice", label: t("bulk.maxPrice"), msg: t("bulk.val.priceMaxMissing") });
      if (mn !== null && mx !== null && mn > mx) e.push({ key: "bulkPriceOrder", label: `${t("bulk.minPrice")} / ${t("bulk.maxPrice")}`, msg: t("bulk.val.priceOrder") });
    }
    if (bulkMode === "fixed") {
      const v = parseN(bulkFixed);
      if (v === null) e.push({ key: "bulkFixed", label: t("bulk.fixedPct"), msg: t("bulk.val.fixedMissing") });
      else if (v < 0 || v > 100) e.push({ key: "bulkFixed", label: t("bulk.fixedPct"), msg: t("bulk.val.fixedRange") });
    }
    if (bulkMode === "random") {
      const mn = parseN(bulkRandomMin); const mx = parseN(bulkRandomMax);
      if (mn === null) e.push({ key: "bulkRandomMin", label: t("bulk.randomMin"), msg: t("bulk.val.randomMinMissing") });
      if (mx === null) e.push({ key: "bulkRandomMax", label: t("bulk.randomMax"), msg: t("bulk.val.randomMaxMissing") });
      if ((mn !== null && (mn < 0 || mn > 100)) || (mx !== null && (mx < 0 || mx > 100))) e.push({ key: "bulkRandomRange", label: `${t("bulk.randomMin")} / ${t("bulk.randomMax")}`, msg: t("bulk.val.randomRange") });
      if (mn !== null && mx !== null && mn > mx) e.push({ key: "bulkRandomOrder", label: `${t("bulk.randomMin")} / ${t("bulk.randomMax")}`, msg: t("bulk.val.randomOrder") });
    }
    if (bulkMode === "slabs") {
      const enabled = bulkSlabs.filter((s) => s.enabled);
      if (enabled.length === 0) e.push({ key: "bulkNoSlab", label: t("bulk.modeSlabs"), msg: t("bulk.val.noSlab") });
      bulkSlabs.forEach((s, idx) => {
        if (!s.enabled) return;
        const label = `${t("bulk.slab")} ${idx + 1}`;
        const from = parseN(s.fromPrice); const to = s.toPrice.trim() === "" ? null : parseN(s.toPrice);
        const mn = parseN(s.minPercent); const mx = parseN(s.maxPercent);
        if (from === null) e.push({ key: `slab${idx}From`, label: `${label} — ${t("bulk.slabFrom")}`, msg: t("bulk.val.slabFromMissing") });
        if (from !== null && to !== null && from > to) e.push({ key: `slab${idx}Order`, label, msg: t("bulk.val.slabOrder") });
        if (mn === null || mx === null) e.push({ key: `slab${idx}PctMissing`, label, msg: t("bulk.val.slabPctMissing") });
        else {
          if (mn < 0 || mn > 100 || mx < 0 || mx > 100) e.push({ key: `slab${idx}PctRange`, label, msg: t("bulk.val.slabPctRange") });
          if (mn > mx) e.push({ key: `slab${idx}PctOrder`, label, msg: t("bulk.val.slabPctOrder") });
        }
      });
    }
    return e;
  }
  function bulkPayload() {
    const parseN = (v: string) => { const n = parseInt(v, 10); return v.trim() === "" || Number.isNaN(n) ? null : n; };
    return {
      adminId: user!.id,
      scopeType: bulkScopeType,
      category: bulkScopeType === "category" ? bulkCategory : null,
      minPrice: bulkScopeType === "price_range" ? parseN(bulkMinPrice) : null,
      maxPrice: bulkScopeType === "price_range" ? parseN(bulkMaxPrice) : null,
      mode: bulkMode,
      fixedPercent: bulkMode === "fixed" ? parseN(bulkFixed) : null,
      randomMin: bulkMode === "random" ? parseN(bulkRandomMin) : null,
      randomMax: bulkMode === "random" ? parseN(bulkRandomMax) : null,
      slabs: bulkMode === "slabs" ? bulkSlabs.filter((s) => s.enabled).map((s) => ({ fromPrice: parseN(s.fromPrice) ?? 0, toPrice: s.toPrice.trim() === "" ? null : parseN(s.toPrice), minPercent: parseN(s.minPercent) ?? 0, maxPercent: parseN(s.maxPercent) ?? 0 })) : [],
    };
  }
  const previewBulk = useMutation({ mutationFn: () => api.previewBulkProfit(bulkPayload()), onSuccess: (r) => { if (!r.ok) { setBulkServerErr(r.error ?? "Preview failed."); setBulkPreview(null); return; } setBulkServerErr(null); setBulkPreview(r); setBulkConfirming(false); setBulkApplied(null); }, onError: (e) => setBulkServerErr(String(e)) });
  const applyBulk = useMutation({ mutationFn: () => api.applyBulkProfit(bulkPayload()), onSuccess: (r) => { if (!r.ok) { setBulkServerErr(r.error ?? "Apply failed."); return; } setBulkServerErr(null); setBulkApplied(`${t("bulk.appliedOk")} ${r.updatedCount} · ${r.summary}`); setBulkPreview(null); setBulkConfirming(false); setBulkTouched(false); queryClient.invalidateQueries({ queryKey: ["products"] }); queryClient.invalidateQueries({ queryKey: ["bulk-profit-history"] }); queryClient.invalidateQueries({ queryKey: ["admin-overview"] }); }, onError: (e) => setBulkServerErr(String(e)) });
  const changeGmail = useMutation({ mutationFn: () => api.adminChangeOwnEmail({ adminId: user!.id, newEmail: gmailForm.newEmail.trim(), currentPassword: gmailForm.currentPassword }), onSuccess: (r) => { if (!r.ok) { setGmailServerErr(r.error ?? "Failed."); setGmailOk(null); return; } setGmailServerErr(null); setGmailOk(`${t("adm.gmailChangedOk")} ${r.newEmail ?? ""}`); if (r.user && onUserUpdated) onUserUpdated(r.user); setGmailForm({ newEmail: "", currentPassword: "" }); setGmailTouched(false); invalidateAdminAccounts(); }, onError: (e) => setGmailServerErr(String(e)) });
  const changePw = useMutation({ mutationFn: () => api.adminChangeOwnPassword({ adminId: user!.id, currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword }), onSuccess: (r) => { if (!r.ok) { setPwServerErr(r.error ?? "Failed."); setPwOk(null); return; } setPwServerErr(null); setPwOk(t("adm.passwordChangedOk")); setPwForm({ currentPassword: "", newPassword: "", confirmPassword: "" }); setPwTouched(false); }, onError: (e) => setPwServerErr(String(e)) });
  const createExtraAdmin = useMutation({ mutationFn: () => api.adminCreateAdditionalAdmin({ adminId: user!.id, creatorPassword: addAdminForm.creatorPassword, name: addAdminForm.name.trim(), email: addAdminForm.email.trim(), password: addAdminForm.password }), onSuccess: (r) => { if (!r.ok) { setAddAdminServerErr(r.error ?? "Failed."); setAddAdminOk(null); return; } setAddAdminServerErr(null); setAddAdminOk(`${t("adm.adminAddedOk")} ${r.user?.email ?? addAdminForm.email.trim()}`); setAddAdminForm({ name: "", email: "", password: "", confirmPassword: "", creatorPassword: "" }); setAddAdminTouched(false); invalidateAdminAccounts(); }, onError: (e) => setAddAdminServerErr(String(e)) });
  const resetAdminPw = useMutation({ mutationFn: () => api.adminResetAdminPassword({ adminId: user!.id, targetAdminId: resetTargetId!, actorPassword: resetForm.actorPassword, newPassword: resetForm.newPassword }), onSuccess: (r) => { const target = (adminAccounts.data?.admins ?? []).find((a) => a.id === resetTargetId); if (!r.ok) { setResetServerErr(r.error ?? "Failed."); setResetOk(null); return; } setResetServerErr(null); setResetOk(`${t("adm.resetPwOk")} ${target?.email ?? ""}`); setResetForm({ newPassword: "", confirmPassword: "", actorPassword: "" }); setResetTouched(false); setResetTargetId(null); invalidateAdminAccounts(); }, onError: (e) => setResetServerErr(String(e)) });
  const removeAdmin = useMutation({ mutationFn: () => api.adminRemoveAdmin({ adminId: user!.id, targetAdminId: removeTarget!.id, actorPassword: removePassword }), onSuccess: (r) => { if (!r.ok) { setRemoveServerErr(r.error ?? "Failed."); return; } setRemoveOk(`${t("adm.adminRemovedOk")} ${removeTarget?.email ?? ""}`); setRemoveServerErr(null); setRemoveTarget(null); setRemovePassword(""); setRemoveTouched(false); invalidateAdminAccounts(); }, onError: (e) => setRemoveServerErr(String(e)) });
  const completeReset = useMutation({ mutationFn: (args: { requestId: number; newPassword: string }) => api.adminCompletePasswordReset({ adminId: user!.id, requestId: args.requestId, newPassword: args.newPassword }), onSuccess: (r, args) => { const req = (resetRequests.data?.requests ?? []).find((x) => x.id === args.requestId); if (!r.ok) { setResetReqErr(r.error ?? "Failed."); setResetReqOk(null); return; } setResetReqErr(null); setResetReqOk(`${t("adm.resetDoneOk")} ${req?.email ?? req?.name ?? ""} — ${t("adm.resetTellClient")}`); setResetCopyMsg(args.newPassword ? `Hello, your sheinmart password has been reset. Login ID: ${req?.email ?? req?.phone ?? ""}  New Password: ${args.newPassword}  Please sign in at sheinmart.com and change this password after login.` : null); setResetOpenId(null); queryClient.invalidateQueries({ queryKey: ["password-reset-requests"] }); markSeen.mutate({ kind: "reset", refId: args.requestId }); }, onError: (e) => setResetReqErr(String(e)) });
  const setUserPw = useMutation({
    mutationFn: (userId: number) => { const d = directPwDraft[userId] ?? { newPassword: "", confirmPassword: "" }; return api.adminSetUserPassword({ adminId: user!.id, userId, newPassword: d.newPassword, confirmPassword: d.confirmPassword }); },
    onSuccess: (r, userId) => { if (!r.ok) { setDirectPwResult({ userId, ok: false, text: r.error ?? "Failed." }); return; } setDirectPwResult({ userId, ok: true, text: `${t("adm.setPwOk")} ${r.accountName ?? ""} (${r.loginId ?? ""})` }); setDirectPwDraft({ ...directPwDraft, [userId]: { newPassword: "", confirmPassword: "" } }); invalidateAdmin(); },
    onError: (e) => setDirectPwResult({ userId: directPwOpen ?? 0, ok: false, text: String(e) }),
  });
  function renderSetUserPassword(target: { id: number; name: string }) {
    const d = directPwDraft[target.id] ?? { newPassword: "", confirmPassword: "" };
    const res = directPwResult?.userId === target.id ? directPwResult : null;
    return (
      <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <button type="button" aria-label={`Set a new password for ${target.name}`} aria-expanded={directPwOpen === target.id} onClick={() => setDirectPwOpen(directPwOpen === target.id ? null : target.id)} className="font-display text-sm font-bold text-[var(--accent)]">{t("adm.setPwOpen")}</button>
        {directPwOpen === target.id && (
          <form className="mt-3" onSubmit={(e) => { e.preventDefault(); if (!d.newPassword) { setDirectPwResult({ userId: target.id, ok: false, text: t("cp.val.newMissing") }); return; } if (d.newPassword.length < 8) { setDirectPwResult({ userId: target.id, ok: false, text: t("adm.val.newPwShort") }); return; } if (d.newPassword !== d.confirmPassword) { setDirectPwResult({ userId: target.id, ok: false, text: t("cp.val.mismatch") }); return; } setUserPw.mutate(target.id); }}>
            <h4 className="font-display font-bold text-[var(--text)]">{t("adm.setPwTitle")} — {target.name}</h4>
            <p className="mt-1 text-xs leading-snug text-[var(--dim)]">{t("adm.setPwSub")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t("cp.new")}><span className="flex gap-1"><input type={showTypedPw ? "text" : "password"} value={d.newPassword} onChange={(e) => setDirectPwDraft({ ...directPwDraft, [target.id]: { ...d, newPassword: e.target.value } })} className={inputCls} aria-label={`New password for ${target.name}`} /><button type="button" aria-label="Show or hide the new password while typing" onClick={() => setShowTypedPw(!showTypedPw)} className="shrink-0 rounded-lg border border-[var(--border)] px-2.5">{showTypedPw ? aEyeOff : aEye}</button></span></Field>
              <Field label={t("cp.confirm")}><input type={showTypedPw ? "text" : "password"} value={d.confirmPassword} onChange={(e) => setDirectPwDraft({ ...directPwDraft, [target.id]: { ...d, confirmPassword: e.target.value } })} className={inputCls} aria-label={`Confirm new password for ${target.name}`} /></Field>
            </div>
            {res && (res.ok ? <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {res.text}</p> : <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {res.text}</p>)}
            <button type="submit" disabled={setUserPw.isPending} className={primaryBtn + " mt-3"}>{t("adm.setPwBtn")}</button>
          </form>
        )}
        {directPwOpen !== target.id && res?.ok && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {res.text}</p>}
      </div>
    );
  }

  function renderBulkProfitPanel() {
    return (
      <>
            {/* Bulk Profit % panel — its own Profit % section */}
            <div className="mt-3 rounded-2xl border-2 border-[var(--accent)]/30 bg-[var(--surface)] p-4">
              <h4 className="font-display text-base font-bold text-[var(--text)]">📊 {t("bulk.title")}</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("bulk.sub")}</p>
              {bulkLast ? (
                <div className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-sm">
                  <p className="font-display font-bold text-[var(--text)]">🕘 {t("bulk.lastChange")}</p>
                  <p className="mt-0.5 text-[var(--text)]">{new Date(bulkLast.createdAt).toLocaleString()} · {bulkLast.scopeLabel} · {bulkLast.modeLabel} · {bulkLast.affectedCount} {t("bulk.applyProducts")}</p>
                  <p className="text-xs text-[var(--dim)]">{bulkLast.detail}</p>
                </div>
              ) : (
                <p className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--dim)]">{t("bulk.noHistory")}</p>
              )}
              {(bulkHistory.data?.history ?? []).length > 1 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">{t("bulk.historyAll")} ({(bulkHistory.data?.history ?? []).length})</summary>
                  <div className="mt-2 flex flex-col gap-1.5">{(bulkHistory.data?.history ?? []).map((h) => (<p key={h.id} className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text)]">{new Date(h.createdAt).toLocaleString()} · {h.scopeLabel} · {h.modeLabel} · {h.affectedCount} {t("bulk.applyProducts")} — {h.detail}</p>))}</div>
                </details>
              )}
              <form className="mt-4" noValidate onSubmit={(e) => { e.preventDefault(); setBulkTouched(true); setBulkServerErr(null); setBulkApplied(null); if (bulkErrors().length > 0) { setBulkPreview(null); return; } previewBulk.mutate(); }}>
                {bulkTouched && bulkErrsNow.length > 0 && <ValidationSummary sectionLabel={t("bulk.title")} items={bulkErrsNow.map((e) => ({ label: e.label, msg: e.msg }))} />}
                <fieldset className="mt-3">
                  <legend className="font-display text-sm font-bold text-[var(--text)]">{t("bulk.scope")}</legend>
                  <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t("bulk.scope")}>
                    {([["all", t("bulk.scopeAll")], ["category", t("bulk.scopeCategory")], ["price_range", t("bulk.scopePrice")]] as const).map(([v, lab]) => (
                      <button key={v} type="button" role="radio" aria-checked={bulkScopeType === v} aria-label={lab} onClick={() => { setBulkScopeType(v); setBulkPreview(null); setBulkConfirming(false); }} className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold ${bulkScopeType === v ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}>{lab}</button>
                    ))}
                  </div>
                  {bulkScopeType === "category" && (
                    <div className="mt-3 max-w-sm">
                      <Field label={t("bulk.category")}>
                        <select value={bulkCategory} onChange={(e) => { setBulkCategory(e.target.value); setBulkPreview(null); }} className={errInputCls(!!bulkErrFor("bulkCategory"))} aria-label="Bulk category">{CATEGORIES.filter((c) => c !== "All").map((c) => (<option key={c} value={c}>{c}</option>))}</select>
                        <FieldError msg={bulkErrFor("bulkCategory")} />
                      </Field>
                    </div>
                  )}
                  {bulkScopeType === "price_range" && (
                    <div className="mt-3 grid max-w-lg gap-3 sm:grid-cols-2">
                      <Field label={t("bulk.minPrice")}><input type="number" inputMode="numeric" min={0} value={bulkMinPrice} onChange={(e) => { setBulkMinPrice(e.target.value); setBulkPreview(null); }} placeholder="0" className={errInputCls(!!bulkErrFor("bulkMinPrice"))} aria-label="Bulk minimum base price in rupees" /><FieldError msg={bulkErrFor("bulkMinPrice")} /></Field>
                      <Field label={t("bulk.maxPrice")}><input type="number" inputMode="numeric" min={0} value={bulkMaxPrice} onChange={(e) => { setBulkMaxPrice(e.target.value); setBulkPreview(null); }} placeholder="4999" className={errInputCls(!!bulkErrFor("bulkMaxPrice"))} aria-label="Bulk maximum base price in rupees" /><FieldError msg={bulkErrFor("bulkMaxPrice")} /></Field>
                      <FieldError msg={bulkErrFor("bulkPriceOrder")} />
                    </div>
                  )}
                </fieldset>
                <fieldset className="mt-4">
                  <legend className="font-display text-sm font-bold text-[var(--text)]">{t("bulk.mode")}</legend>
                  <div className="mt-2 flex flex-col gap-2" role="radiogroup" aria-label={t("bulk.mode")}>
                    {([["fixed", t("bulk.modeFixed")], ["random", t("bulk.modeRandom")], ["slabs", t("bulk.modeSlabs")]] as const).map(([v, lab]) => (
                      <button key={v} type="button" role="radio" aria-checked={bulkMode === v} aria-label={lab} onClick={() => { setBulkMode(v); setBulkPreview(null); setBulkConfirming(false); }} className={`rounded-xl border px-3.5 py-2 text-left text-sm font-semibold ${bulkMode === v ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}>{bulkMode === v ? "● " : "○ "}{lab}</button>
                    ))}
                  </div>
                  {bulkMode === "fixed" && (
                    <div className="mt-3 max-w-xs">
                      <Field label={t("bulk.fixedPct")}><input type="number" inputMode="numeric" min={0} max={100} value={bulkFixed} onChange={(e) => { setBulkFixed(e.target.value); setBulkPreview(null); }} className={errInputCls(!!bulkErrFor("bulkFixed"))} aria-label="Bulk fixed profit percent" /><FieldError msg={bulkErrFor("bulkFixed")} /></Field>
                    </div>
                  )}
                  {bulkMode === "random" && (
                    <div className="mt-3">
                      <div className="grid max-w-lg gap-3 sm:grid-cols-2">
                        <Field label={t("bulk.randomMin")}><input type="number" inputMode="numeric" min={0} max={100} value={bulkRandomMin} onChange={(e) => { setBulkRandomMin(e.target.value); setBulkPreview(null); }} className={errInputCls(!!bulkErrFor("bulkRandomMin"))} aria-label="Bulk random minimum profit percent" /><FieldError msg={bulkErrFor("bulkRandomMin")} /></Field>
                        <Field label={t("bulk.randomMax")}><input type="number" inputMode="numeric" min={0} max={100} value={bulkRandomMax} onChange={(e) => { setBulkRandomMax(e.target.value); setBulkPreview(null); }} className={errInputCls(!!bulkErrFor("bulkRandomMax"))} aria-label="Bulk random maximum profit percent" /><FieldError msg={bulkErrFor("bulkRandomMax")} /></Field>
                      </div>
                      <FieldError msg={bulkErrFor("bulkRandomRange")} /><FieldError msg={bulkErrFor("bulkRandomOrder")} />
                      <p className="mt-2 text-xs text-[var(--dim)]">{t("bulk.randomHint")}</p>
                    </div>
                  )}
                  {bulkMode === "slabs" && (
                    <div className="mt-3 flex flex-col gap-3">
                      <p className="text-xs text-[var(--dim)]">{t("bulk.slabHint")}</p>
                      <FieldError msg={bulkErrFor("bulkNoSlab")} />
                      {bulkSlabs.map((s, idx) => (
                        <div key={idx} className={`rounded-xl border p-3 ${s.enabled ? "border-[var(--border)] bg-[var(--surface)]" : "border-dashed border-[var(--border)] bg-[var(--surface-alt)] opacity-80"}`}>
                          <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-[var(--text)]">
                            <input type="checkbox" checked={s.enabled} onChange={(e) => { const next = bulkSlabs.slice(); next[idx] = { ...s, enabled: e.target.checked }; setBulkSlabs(next); setBulkPreview(null); }} aria-label={`Use slab ${idx + 1}`} />
                            {t("bulk.slab")} {idx + 1} — {t("bulk.slabEnable")}
                          </label>
                          {s.enabled && (
                            <div className="mt-2 grid gap-2 sm:grid-cols-4">
                              <Field label={t("bulk.slabFrom")}><input type="number" inputMode="numeric" min={0} value={s.fromPrice} onChange={(e) => { const next = bulkSlabs.slice(); next[idx] = { ...s, fromPrice: e.target.value }; setBulkSlabs(next); setBulkPreview(null); }} className={errInputCls(!!bulkErrFor(`slab${idx}From`))} aria-label={`Slab ${idx + 1} from price`} /><FieldError msg={bulkErrFor(`slab${idx}From`)} /></Field>
                              <Field label={t("bulk.slabTo")}><input type="number" inputMode="numeric" min={0} value={s.toPrice} onChange={(e) => { const next = bulkSlabs.slice(); next[idx] = { ...s, toPrice: e.target.value }; setBulkSlabs(next); setBulkPreview(null); }} placeholder="∞" className={inputCls} aria-label={`Slab ${idx + 1} to price`} /></Field>
                              <Field label={t("bulk.slabMin")}><input type="number" inputMode="numeric" min={0} max={100} value={s.minPercent} onChange={(e) => { const next = bulkSlabs.slice(); next[idx] = { ...s, minPercent: e.target.value }; setBulkSlabs(next); setBulkPreview(null); }} className={inputCls} aria-label={`Slab ${idx + 1} minimum profit percent`} /></Field>
                              <Field label={t("bulk.slabMax")}><input type="number" inputMode="numeric" min={0} max={100} value={s.maxPercent} onChange={(e) => { const next = bulkSlabs.slice(); next[idx] = { ...s, maxPercent: e.target.value }; setBulkSlabs(next); setBulkPreview(null); }} className={inputCls} aria-label={`Slab ${idx + 1} maximum profit percent`} /></Field>
                              <div className="sm:col-span-4"><FieldError msg={bulkErrFor(`slab${idx}Order`)} /><FieldError msg={bulkErrFor(`slab${idx}PctMissing`)} /><FieldError msg={bulkErrFor(`slab${idx}PctRange`)} /><FieldError msg={bulkErrFor(`slab${idx}PctOrder`)} /></div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </fieldset>
                {bulkServerErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {bulkServerErr}</p>}
                {bulkApplied && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {bulkApplied}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="submit" disabled={previewBulk.isPending} className={primaryBtn}>{previewBulk.isPending ? t("bulk.previewing") : `${t("bulk.previewBtn")}`}</button>
                </div>
              </form>
              {bulkPreview && (
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3.5">
                  <h5 className="font-display font-bold text-[var(--text)]">{t("bulk.previewTitle")}</h5>
                  <p className="mt-1 text-sm text-[var(--text)]"><strong>{bulkPreview.count}</strong> {t("bulk.previewCount")}</p>
                  <p className="mt-0.5 break-words text-xs text-[var(--dim)]">{bulkPreview.summary}</p>
                  {bulkMode === "random" || bulkMode === "slabs" ? <p className="mt-1 text-xs text-[var(--dim)]">Random % are freshly drawn on Apply, so final values stay inside the same range but may differ slightly from this preview sample.</p> : null}
                  {bulkPreview.count === 0 ? (
                    <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {t("bulk.previewNone")}</p>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-col gap-2">
                        {bulkPreview.samples.map((sm) => (
                          <div key={sm.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                            <p className="line-clamp-1 font-semibold text-[var(--text)]">{sm.name}</p>
                            <p className="mt-0.5 text-xs text-[var(--dim)]">{sm.category} · {t("bulk.basePrice")} {fmt(sm.basePrice)}</p>
                            <p className="mt-1 text-sm text-[var(--text)]">{t("sd.profit")}: <strong>{sm.oldPercent}% → {sm.newPercent}%</strong> · {t("bulk.buyerPrice")}: <strong>{fmt(sm.oldBuyerPrice)} → {fmt(sm.newBuyerPrice)}</strong></p>
                          </div>
                        ))}
                      </div>
                      {!bulkConfirming ? (
                        <button type="button" aria-label={`${t("bulk.applyBtn")} ${bulkPreview.count} ${t("bulk.applyProducts")}`} onClick={() => setBulkConfirming(true)} className={goldBtn + " mt-3 w-full sm:w-auto"}>{t("bulk.applyBtn")} {bulkPreview.count} {t("bulk.applyProducts")}</button>
                      ) : (
                        <div className="mt-3 rounded-xl border-2 border-amber-400 bg-[var(--warning-bg)] p-3">
                          <p className="text-sm font-bold text-[var(--warning-text-bright)]">Apply this bulk change to {bulkPreview.count} products? This updates shop prices and seller profit at once. Past orders will not change.</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" aria-label={`Confirm apply bulk profit to ${bulkPreview.count} products`} disabled={applyBulk.isPending} onClick={() => applyBulk.mutate()} className="rounded-lg bg-[var(--accent)] px-4 py-2 font-display text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50">{applyBulk.isPending ? t("bulk.applying") : `${t("bulk.applyBtn")} ${bulkPreview.count} ${t("bulk.applyProducts")}`}</button>
                            <button type="button" aria-label="Cancel bulk apply" onClick={() => setBulkConfirming(false)} className={ghostBtn + " px-3 py-2 text-sm"}>{t("adm.cancel")}</button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
      </>
    );
  }

  // --- Seller detail → Orders tab: Quick Send Order ---
  // A compact list of THIS seller's own added products. Each row is just
  // product name + price, a quantity box and a Send Order button — one
  // click sends the order straight to this seller (no customer form).
  function renderSellerQuickSend(seller: SellerApplication) {
    const myPicks = (sellerProductsList.data?.rows ?? []).filter((r) => r.sellerId === seller.id);
    return (
      <section aria-label={t("qs.title")} className="mt-3 rounded-2xl border border-[var(--gold)]/60 bg-[var(--surface)] p-3">
        <h4 className="flex flex-wrap items-center gap-2 font-display text-base font-bold text-[var(--text)]">
          {t("qs.title")}
        </h4>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("qs.sub")}</p>
        {quickErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {quickErr}</p>}
        {quickOk && <div role="status" className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-center justify-center gap-3 rounded-xl bg-emerald-600 px-4 py-3 text-center text-sm font-bold text-white shadow-xl"><span>✓ {quickOk}</span><button type="button" aria-label="Dismiss" onClick={() => setQuickOk(null)} className="shrink-0 rounded-full bg-white/20 px-2 py-0.5">×</button></div>}
        {quickConfirm && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !quickSend.isPending && setQuickConfirm(null)}>
          <div role="alertdialog" aria-modal="true" aria-label="Confirm send order" className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="font-display text-base font-extrabold text-[var(--text)]">Confirm this order?</p>
            <p className="mt-1 text-sm text-[var(--dim)]">{quickConfirm.productName} · Seller: {quickConfirm.sellerName}</p>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm">
              <span className="text-[var(--dim)]">Product price</span><span className="text-right font-bold text-[var(--text)]">{fmtExact(quickConfirm.sellerPays / quickConfirm.qty)} each</span>
              <span className="text-[var(--dim)]">Profit ({quickConfirm.profitPercent}%)</span><span className="text-right font-bold text-[var(--accent)]">{fmtExact(quickConfirm.profitTotal / quickConfirm.qty)} each</span>
              <span className="text-[var(--dim)]">Selling price</span><span className="text-right font-bold text-[var(--text)]">{fmtExact(quickConfirm.unitPrice)} each</span>
              <span className="text-[var(--dim)]">Qty</span><span className="text-right font-bold text-[var(--text)]">× {quickConfirm.qty}</span>
              <span className="text-[var(--dim)]">Product total (Seller pays)</span><span className="text-right font-bold text-[var(--text)]">{fmtExact(quickConfirm.sellerPays)}</span>
              <span className="text-[var(--dim)]">Profit total</span><span className="text-right font-bold text-[var(--accent)]">{fmtExact(quickConfirm.profitTotal)}</span>
              <span className="font-semibold text-[var(--text)]">Total</span><span className="text-right font-extrabold text-[var(--text)]">{fmtExact(quickConfirm.total)}</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button type="button" disabled={quickSend.isPending} onClick={() => { const c = quickConfirm; quickSend.mutate({ productId: c.productId, qty: c.qty, profitPercent: c.profitPercent }); }} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{quickSend.isPending ? t("qs.sending") : "Confirm Send"}</button>
              <button type="button" disabled={quickSend.isPending} onClick={() => setQuickConfirm(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("adm.cancel")}</button>
            </div>
          </div>
          </div>
        )}
        {myPicks.length === 0 ? (
          <p className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--dim)]">{t("qs.noProducts")}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {myPicks.map((r) => {
              const qtyRaw = quickQty[r.productId] ?? "1";
              const qtyN = parseInt(qtyRaw, 10);
              const qtyValid = !Number.isNaN(qtyN) && qtyN >= 1 && qtyN <= 99;
              const sending = quickSend.isPending && quickSend.variables?.productId === r.productId;
              const profitRaw = quickProfit[r.productId] ?? String(r.profitPercent);
              const profitN = parseFloat(profitRaw);
              const profitValid = !Number.isNaN(profitN) && profitN >= 0 && profitN <= 500;
              const profitAmt = profitValid ? Math.round((r.basePrice * profitN) / 100) : r.profitAmount;
              const sellPrice = r.basePrice + profitAmt;
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2">
                  <div className="min-w-0 flex-1 basis-56 leading-snug">
                    <p className="line-clamp-1 text-sm font-semibold leading-tight text-[var(--text)]">{r.productName}</p>
                    <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">Product price <span className="font-bold text-[var(--text)]">{fmtExact(r.basePrice)} each</span> · <span className="font-bold text-[var(--accent)]">Profit {fmtExact(profitAmt)} each</span> · Selling price <span className="font-bold text-[var(--text)]">{fmtExact(sellPrice)} each</span> · {t("qs.stock")}: {r.stock}</p>
                    {(qtyValid ? qtyN : 1) > 1 && <p className="mt-0.5 text-xs font-bold leading-snug text-[var(--text)]">Qty {qtyN} · Product total {fmtExact(r.basePrice * qtyN)} · <span className="text-[var(--accent)]">Profit {fmtExact(profitAmt * qtyN)}</span> · Total {fmtExact(sellPrice * qtyN)}</p>}
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--dim)]">
                    {t("qs.qty")}
                    <input
                      type="number" min={1} max={99} value={qtyRaw}
                      onChange={(e) => setQuickQty({ ...quickQty, [r.productId]: e.target.value })}
                      className="w-16 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-bold text-[var(--text)]"
                      aria-label={`Quantity for ${r.productName}`}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--dim)]">
                    Profit %
                    <input
                      type="number" min={0} max={500} step="0.5" value={profitRaw}
                      onChange={(e) => setQuickProfit({ ...quickProfit, [r.productId]: e.target.value })}
                      className="w-16 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-bold text-[var(--text)]"
                      aria-label={`Profit percent for ${r.productName}`}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Send order of ${r.productName} to ${seller.storeName ?? seller.name}`}
                    disabled={!qtyValid || !profitValid || quickSend.isPending}
                    onClick={() => { setQuickErr(null); setQuickOk(null); setQuickConfirm({ productId: r.productId, productName: r.productName, qty: qtyN, profitPercent: profitN, sellerName: seller.storeName ?? seller.name, unitPrice: sellPrice, total: sellPrice * qtyN, profitTotal: profitAmt * qtyN, sellerPays: r.basePrice * qtyN }); }}
                    className={goldBtn + " px-3 py-2 text-xs"}
                  >
                    {sending ? t("qs.sending") : t("qs.sendBtn")}
                  </button>
                  {!qtyValid && qtyRaw.trim() !== "" && <p className="w-full text-xs font-semibold text-rose-600">⚠ {t("so.val.qty")}</p>}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  // --- Seller detail: this seller's orders — READ-ONLY compact view.
  // Status changes / approve / reminders live in the main Admin Orders
  // section only, so nothing here can be tapped by mistake. ---
  function renderSellerOrdersAdmin(seller: SellerApplication) {
    const orders = sellerOrdersAdmin.data?.orders ?? [];
    return (
      <section aria-label={t("sord.title")} className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-display text-sm font-bold text-[var(--text)]">{t("sord.title")} ({orders.length})</h4>
          <button type="button" onClick={() => setSection("orders")} className="ml-auto text-xs font-bold text-[var(--accent)]">Manage in Orders →</button>
        </div>
        {sellerOrdersAdmin.isPending ? (
          <p className="mt-2 text-sm text-[var(--dim)]">{t("common.loading")}</p>
        ) : orders.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">{t("sord.none")}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {(showAllSellerOrders ? orders : orders.slice(0, 4)).map((o) => (
              <div key={o.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <strong className="text-[var(--text)]">Order #{o.id}</strong>
                  <StatusBadge status={o.status} />
                  {o.paidFromWallet && <span className="rounded-full bg-[var(--success-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--success-text)]">{t("sord.paidFromWallet")}</span>}
                  <span className="ml-auto text-[11px] text-[var(--dim)]">{new Date(o.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · {new Date(o.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
                </div>
                <p className="mt-1 truncate text-sm text-[var(--text)]">{o.items.map((it) => `${it.productName} × ${it.qty}`).join(", ")}</p>
                <p className="mt-0.5 text-xs text-[var(--dim)]">
                  {t("so.total")}: <strong className="text-[var(--text)]">{fmt(o.total)}</strong> · {t("fin.profit")}: <strong className="text-emerald-600">{fmtExact(o.sellerProfit)}</strong> · {t("sord.payable")}: <strong className="text-[var(--text)]">{fmtExact(o.payableCost)}</strong>
                </p>
              </div>
            ))}
          </div>
        )}
        {orders.length > 4 && (
          <button type="button" onClick={() => setShowAllSellerOrders(!showAllSellerOrders)} className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-sm font-bold text-[var(--accent)]">
            {showAllSellerOrders ? "Show Less ↑" : `View More Orders (${orders.length - 4} more) ↓`}
          </button>
        )}
        {/* Notice to this seller — one-click warning templates + custom.
            Kept here in the seller Orders tab (easy manage, no duplicate). */}
        <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <h5 className="font-display text-sm font-bold text-[var(--text)]">{t("notice.generalTitle")}</h5>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {([
              ["⚠ Order late — deliver today", "Warning: Your order is late. Please deliver / complete it today. If there is any problem, contact Customer Service now."],
              ["Please complete your pending order", "Notice: Your order is still pending. Please complete it as soon as possible."],
              ["Complete your order before withdrawal", "Notice: Please complete your pending order first. Withdrawal will be processed after the order is completed."],
              ["Please send a clear deposit proof", "Notice: Please send a clear deposit proof (transaction hash or screenshot) so Customer Service can verify it."],
              ["Please update your store details", "Notice: Please update your store details and keep your profile information complete."],
            ] as Array<[string, string]>).map(([label, msg]) => (
              <button key={label} type="button" onClick={() => { setNoticeResult(null); setNoticeConfirm({ sellerId: seller.id, sellerName: seller.storeName ?? seller.name, message: msg }); }} className="rounded-full border border-[var(--gold)]/70 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">{label}</button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">{[["⚠ Complete orders or account freeze", "Warning: Please complete your pending orders immediately. If orders are not completed quickly, your account will be frozen and withdrawals will be stopped until they are completed."], ["Please complete your pending orders", "Notice: You have pending orders. Please complete them as soon as possible."]].map(([label, msg]) => (<button key={label} type="button" disabled={sendNotice.isPending} onClick={() => { setNoticeResult(null); setNoticeConfirm({ sellerId: seller.id, sellerName: seller.storeName ?? seller.name, message: msg }); }} className="rounded-full border border-[var(--gold)]/70 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">{label}</button>))}</div>
          <textarea value={noticeGeneral} onChange={(e) => setNoticeGeneral(e.target.value)} rows={2} placeholder={t("notice.generalPh")} className={inputCls + " mt-2.5"} aria-label="General notice message for this seller" />
          {noticeResult?.key === "general" && (noticeResult.ok
            ? <p role="status" className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white"><span>✓ {noticeResult.text}</span><button type="button" aria-label="Dismiss" onClick={() => setNoticeResult(null)} className="shrink-0 rounded-full bg-white/20 px-2 py-0.5">×</button></p>
            : <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {noticeResult.text}</p>)}
          <button type="button" aria-label="Send general notice to this seller" disabled={sendNotice.isPending || noticeGeneral.trim().length < 5} onClick={() => { setNoticeResult(null); setNoticeConfirm({ sellerId: seller.id, sellerName: seller.storeName ?? seller.name, message: noticeGeneral.trim() }); }} className={primaryBtn + " mt-2 px-3 py-2 text-xs"}>{t("notice.send")}</button>
          {noticeGeneral.trim().length > 0 && noticeGeneral.trim().length < 5 && <p className="mt-1 text-xs font-semibold text-rose-600">{t("notice.tooShort")}</p>}
          {noticeConfirm && noticeConfirm.sellerId === seller.id && (
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !sendNotice.isPending && setNoticeConfirm(null)}>
              <div role="alertdialog" aria-modal="true" aria-label="Confirm send notice" className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <p className="font-display text-base font-extrabold text-[var(--text)]">Send this notice?</p>
                <p className="mt-1 text-xs font-semibold text-[var(--dim)]">Seller: {noticeConfirm.sellerName}</p>
                <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">{noticeConfirm.message}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={sendNotice.isPending} onClick={() => sendNotice.mutate({ sellerId: noticeConfirm.sellerId, orderId: null, message: noticeConfirm.message, key: "general" })} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{sendNotice.isPending ? t("notice.sending") : "Confirm Send"}</button>
                  <button type="button" disabled={sendNotice.isPending} onClick={() => setNoticeConfirm(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("adm.cancel")}</button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  // --- Seller detail: full wallet statement (same figures as the
  // seller's own Wallet — one shared computation) ---
  function renderWalletStatement() {
    const f = sellerFinance.data;
    if (!f) return <p className="mt-2 text-sm text-[var(--dim)]">{t("common.loading")}</p>;
    const uses = f.ledger.filter((e) => e.direction === "debit" && (e.status === "completed" || e.status === "paid" || (e.kind === "order_payment_held" && e.status === "pending")));
    return (
      <section aria-label={t("stmt.title")} className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="font-display font-bold text-[var(--text)]">{t("stmt.title")}</h4>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-[var(--surface-alt)] p-3 text-center">
            <p className="font-display text-base font-extrabold text-[var(--text)] sm:text-lg">{fmtExact(f.totalCreditsCompleted)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">{t("stmt.totalCredited")}</p>
            <p className="text-[10px] leading-tight text-[var(--dim)]">{t("stmt.creditBreakdown")}</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-alt)] p-3 text-center">
            <p className="font-display text-base font-extrabold text-[var(--text)] sm:text-lg">−{fmtExact(f.usedAmount)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">{t("stmt.totalUsed")}</p>
            <p className="text-[10px] leading-tight text-[var(--dim)]">{t("w.typeWithdraw")}: {fmtExact(f.usedAmount - f.totalOrderPayments)} · {t("w.typeOrderPayment")}: {fmtExact(f.totalOrderPayments)}</p>
          </div>
          <div className="rounded-xl bg-[var(--accent)] p-3 text-center text-[var(--accent-ink)]">
            <p className="font-display text-base font-extrabold sm:text-lg">{fmtExact(f.availableBalance)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--accent-ink)]">{t("stmt.remaining")}</p>
            <p className="text-[10px] leading-tight text-[var(--accent-ink)]">{fmtExact(f.totalCreditsCompleted)} − {fmtExact(f.usedAmount)}{f.pendingWithdrawal > 0 ? ` − ${fmtExact(f.pendingWithdrawal)} ${t("fin.pendingWithdraw")}` : ""}</p>
          </div>
        </div>
        {/* Total Withdrawn / Total Deposited — the same shared figures
            the seller's own Wallet shows (paid-out withdrawals only,
            including direct Admin Withdrawals; credited deposits only,
            including direct Customer Service Credits), with both lists. */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-[var(--surface-alt)] p-3 text-center">
            <p className="font-display text-base font-extrabold text-[var(--text)] sm:text-lg">{fmtExact(f.totalWithdrawn)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">⬆️ {t("w.withdrawn")}</p>
            <p className="text-[10px] leading-tight text-[var(--dim)]">{t("fin.withdrawnSub")}</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-alt)] p-3 text-center">
            <p className="font-display text-base font-extrabold text-[var(--text)] sm:text-lg">{fmtExact(f.totalDeposited)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">⬇️ {t("w.deposited")}</p>
            <p className="text-[10px] leading-tight text-[var(--dim)]">{t("fin.depositedSub")}</p>
          </div>
        </div>
        <h5 className="mt-4 font-display text-sm font-bold text-[var(--text)]">{t("fin.withdrawalsList")} ({f.withdrawals.length})</h5>
        {f.withdrawals.length === 0 ? (
          <p className="mt-1 text-sm text-[var(--dim)]">{t("fin.noWithdrawals")}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {f.withdrawals.map((wd) => (
              <div key={wd.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                <span className="rounded-full bg-[var(--success-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--success-text)]">{t("fin.paidBadge")}</span>
                <span className="min-w-0 text-[var(--text)]">{wd.kind === "admin_withdraw" ? t("fin.adminWithdrawal") : wd.method}{wd.paymentReference ? ` · ${wd.paymentReference}` : ""}{wd.note ? ` · ${wd.note}` : ""}</span>
                <span className="ml-auto font-display font-bold text-[var(--text)]">−{fmtExact(wd.amount)}</span>
                <span className="w-full text-[11px] text-[var(--dim)]">{new Date(wd.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
        <h5 className="mt-4 font-display text-sm font-bold text-[var(--text)]">{t("fin.depositsList")} ({f.deposits.length})</h5>
        {f.deposits.length === 0 ? (
          <p className="mt-1 text-sm text-[var(--dim)]">{t("fin.noDeposits")}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {f.deposits.map((dp) => (
              <div key={dp.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                <span className="min-w-0 text-[var(--text)]">{dp.kind === "admin_credit" ? t("fin.adminCredit") : dp.method}{dp.kind !== "admin_credit" && dp.reference ? ` · ${dp.reference}` : ""}{dp.kind === "admin_credit" && dp.note ? ` · ${dp.note}` : ""}</span>
                <span className="ml-auto font-display font-bold text-[var(--text)]">+{fmtExact(dp.amount)}</span>
                <span className="w-full text-[11px] text-[var(--dim)]">{new Date(dp.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
        <h5 className="mt-4 font-display text-sm font-bold text-[var(--text)]">{t("stmt.usedBreakdown")} ({uses.length})</h5>
        {uses.length === 0 ? (
          <p className="mt-1 text-sm text-[var(--dim)]">{t("stmt.noUse")}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {uses.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                <span aria-hidden>{e.kind === "order_payment_held" || e.kind === "order_payment" ? "🧾" : "⬆️"}</span>
                <strong className="text-[var(--text)]">{kindLabel(e.kind)}</strong>
                <span className="text-xs text-[var(--dim)]">{e.reference}{e.method ? ` · ${e.method}` : ""}{e.note ? ` · ${e.note}` : ""}</span>
                <span className="ml-auto font-display font-bold text-[var(--text)]">−{fmtExact(e.amount)}</span>
                <span className="w-full text-[11px] text-[var(--dim)] sm:w-auto">{new Date(e.createdAt).toLocaleString()} · {t("fin.running")}: {fmtExact(e.runningBalance)}</span>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-[var(--dim)]">{t("fin.total")}: <strong>{fmtExact(f.totalBalance)}</strong> · {t("stmt.pendingNote")}: {fmtExact(f.totalPending)} · {t("fin.requestsAwaiting")}: {t("fin.pendingDeposit")} {fmtExact(f.pendingDeposit)} · {t("fin.pendingWithdraw")} {fmtExact(f.pendingWithdrawal)}</p>
      </section>
    );
  }

  // --- Products section: one-click price refresh card ---
  function renderPriceRefreshCard() {
    const last = settings?.lastPriceSyncAt ? new Date(settings.lastPriceSyncAt) : null;
    return (
      <section aria-label={t("price.title")} className="mt-3 rounded-2xl border-2 border-[var(--accent)]/30 bg-[var(--surface)] p-4">
        <h4 className="flex flex-wrap items-center gap-2 font-display text-base font-bold text-[var(--text)]">💲 {t("price.title")}</h4>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("price.sub")}</p>
        <p className="mt-2 text-xs text-[var(--dim)]">
          {t("price.last")}: {last ? <strong className="text-[var(--text)]">{last.toLocaleString()}</strong> : t("price.never")}
          {settings?.lastPriceSyncNote ? <span> · {settings.lastPriceSyncNote}</span> : null}
        </p>
        {priceErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {priceErr}</p>}
        {priceResult && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {priceResult.changed} {t("price.changedWord")} · {priceResult.checked} {t("price.checkedWord")}{priceResult.syncedAt ? ` · ${new Date(priceResult.syncedAt).toLocaleString()}` : ""}</p>
            {priceResult.examples.length > 0 && (
              <>
                <p className="mt-1.5 font-semibold">{t("price.examples")}:</p>
                <ul className="mt-0.5 flex flex-col gap-0.5">
                  {priceResult.examples.map((ex) => (
                    <li key={ex.name} className="text-[13px]"><span className="line-clamp-1">{ex.name}</span> {fmt(ex.oldBuyerPrice)} → <strong>{fmt(ex.newBuyerPrice)}</strong></li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <button type="button" aria-label={t("price.title")} disabled={refreshPrices.isPending} onClick={() => { setPriceResult(null); setPriceErr(null); refreshPrices.mutate(); }} className={goldBtn + " mt-3"}>
          {refreshPrices.isPending ? t("price.refreshing") : t("price.btn")}
        </button>
      </section>
    );
  }

  // --- Products section: bulk auto-add / expand catalog card ---
  function renderBulkGenerateCard() {
    const total = products.data?.products.length ?? 0;
    const val = parseInt(bgenValue, 10) || 0;
    const valid = val >= 1 && (bgenMode === "add" ? true : val > total);
    return (
      <section aria-label={t("bgen.title")} className="mt-3 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
        <h4 className="flex flex-wrap items-center gap-2 font-display text-base font-bold text-[var(--text)]">🧺 {t("bgen.title")}</h4>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("bgen.sub")}</p>
        <p className="mt-2 text-sm text-[var(--text)]">{t("bgen.currentTotal")}: <strong className="font-display">{total}</strong></p>
        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t("bgen.title")}>
          {(["add", "target"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={bgenMode === m} aria-label={t(m === "add" ? "bgen.modeAdd" : "bgen.modeTarget")} onClick={() => { setBgenMode(m); setBgenResult(null); }} className={`rounded-full border px-3.5 py-2 text-sm font-bold ${bgenMode === m ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)]"}`}>
              {bgenMode === m ? "● " : "○ "}{t(m === "add" ? "bgen.modeAdd" : "bgen.modeTarget")}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label={bgenMode === "add" ? t("bgen.modeAdd") : t("bgen.modeTarget")}>
              <input type="number" inputMode="numeric" min={1} value={bgenValue} onChange={(e) => { setBgenValue(e.target.value); setBgenResult(null); }} placeholder={t(bgenMode === "add" ? "bgen.addPh" : "bgen.targetPh")} className={inputCls} aria-label={bgenMode === "add" ? t("bgen.modeAdd") : t("bgen.modeTarget")} />
            </Field>
          </div>
          <button type="button" aria-label={t("bgen.btn")} disabled={!valid || bulkGen.isPending} onClick={() => bulkGen.mutate()} className={goldBtn}>
            {bulkGen.isPending ? t("bgen.adding") : t("bgen.btn")}
          </button>
        </div>
        {bgenResult && !bgenResult.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {bgenResult.error}</p>}
        {bgenResult && bgenResult.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {bgenResult.added} {t("bgen.done")} · {t("bgen.totalNow")} {bgenResult.totalNow}</p>
            {bgenResult.perCategory.length > 0 && <p className="mt-1 text-[13px]">{bgenResult.perCategory.map((c) => `${c.category}: ${c.added}`).join(" · ")}</p>}
          </div>
        )}
      </section>
    );
  }

  // --- Products section: trusted import + kitchen photo fix card ---
  function renderTrustedImportCard() {
    const total = products.data?.products.length ?? 0;
    return (
      <section aria-label={t("imp.title")} className="mt-3 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
        <h4 className="flex flex-wrap items-center gap-2 font-display text-base font-bold text-[var(--text)]">✓ {t("imp.title")}</h4>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("imp.sub")}</p>
        <p className="mt-2 text-sm text-[var(--dim)]">{t("imp.fixSub")}</p>
        <p className="mt-2 text-sm text-[var(--dim)]">{t("imp.sub180")}</p>
        <p className="mt-2 text-sm text-[var(--dim)]">{t("imp.subPremium")}</p>
        <p className="mt-2 text-sm text-[var(--text)]">{t("bgen.currentTotal")}: <strong className="font-display">{total}</strong></p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" aria-label={t("imp.btn")} disabled={importTrusted.isPending} onClick={() => { setImportResult(null); importTrusted.mutate(); }} className={goldBtn}>
            {importTrusted.isPending ? t("imp.importing") : t("imp.btn")}
          </button>
          <button type="button" aria-label={t("imp.fixBtn")} disabled={fixKitchen.isPending} onClick={() => { setKitchenResult(null); fixKitchen.mutate(); }} className={goldBtn}>
            {fixKitchen.isPending ? t("imp.fixing") : t("imp.fixBtn")}
          </button>
          <button type="button" aria-label={t("imp.btn180")} disabled={importReal180.isPending} onClick={() => { setReal180Result(null); importReal180.mutate(); }} className={goldBtn}>
            {importReal180.isPending ? t("imp.importing180") : t("imp.btn180")}
          </button>
          <button type="button" aria-label={t("imp.btnPremium")} disabled={importPremium30.isPending} onClick={() => { setPremium30Result(null); importPremium30.mutate(); }} className={goldBtn}>
            {importPremium30.isPending ? t("imp.importing") : t("imp.btnPremium")}
          </button>
          <button type="button" aria-label={t("imp.btnPriceFix")} disabled={fixPrices.isPending} onClick={() => { setPriceFixResult(null); fixPrices.mutate(); }} className={goldBtn}>
            {fixPrices.isPending ? t("imp.fixingPrices") : t("imp.btnPriceFix")}
          </button>
        </div>
        {importResult && !importResult.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {importResult.error}</p>}
        {importResult && importResult.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {importResult.inserted} {t("imp.done")} · {importResult.skipped} {t("imp.skipped")} · {t("bgen.totalNow")} {importResult.totalNow}</p>
          </div>
        )}
        {real180Result && !real180Result.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {real180Result.error}</p>}
        {real180Result && real180Result.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {real180Result.inserted} {t("imp.done")} · {real180Result.skipped} {t("imp.skipped")} · {t("bgen.totalNow")} {real180Result.totalNow}</p>
          </div>
        )}
        {premium30Result && !premium30Result.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {premium30Result.error}</p>}
        {premium30Result && premium30Result.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {premium30Result.inserted} {t("imp.done")} · {premium30Result.skipped} {t("imp.skipped")} · {t("bgen.totalNow")} {premium30Result.totalNow}</p>
          </div>
        )}
        {priceFixResult && !priceFixResult.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {priceFixResult.error}</p>}
        {priceFixResult && priceFixResult.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {priceFixResult.updated} {t("imp.pricesFixed")}</p>
          </div>
        )}
        {kitchenResult && !kitchenResult.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {kitchenResult.error}</p>}
        {kitchenResult && kitchenResult.ok && (
          <div role="status" className="mt-3 rounded-xl bg-[var(--success-bg)] px-3 py-2.5 text-sm text-[var(--success-text)]">
            <p className="font-bold">✓ {kitchenResult.updated} {t("imp.fixed")} · {kitchenResult.missing} {t("imp.missing")}</p>
          </div>
        )}
      </section>
    );
  }

  // --- Theme & Design section ---
  function renderThemeDesign() {
    const scheme = schemeDraft ?? settings?.colorScheme ?? "navy";
    const layoutD = layoutDraft ?? settings?.layoutDesign ?? "classic";
    const brandMode = brandModeDraft ?? settings?.headerBrandMode ?? "both";
    const schemes: Array<{ id: string; label: StrKey; pal: { accent: string; strong: string; soft: string; gold: string; bg: string } }> = [
      { id: "navy", label: "theme.scheme.navy", pal: { accent: "#1a365d", strong: "#122847", soft: "#e8eef6", gold: "#d97706", bg: "#f6f7f9" } },
      { id: "emerald", label: "theme.scheme.emerald", pal: { accent: "#047857", strong: "#065f46", soft: "#d1fae5", gold: "#b45309", bg: "#f4f8f5" } },
      { id: "royal", label: "theme.scheme.royal", pal: { accent: "#6d28d9", strong: "#5b21b6", soft: "#ede9fe", gold: "#d97706", bg: "#f7f5fc" } },
      { id: "charcoal", label: "theme.scheme.charcoal", pal: { accent: "#1f2937", strong: "#030712", soft: "#e5e7eb", gold: "#dc2626", bg: "#f7f7f8" } },
      { id: "teal", label: "theme.scheme.teal", pal: { accent: "#0f766e", strong: "#115e59", soft: "#ccfbf1", gold: "#ea580c", bg: "#f3f8f7" } },
      { id: "crimson", label: "theme.scheme.crimson", pal: { accent: "#b91c1c", strong: "#991b1b", soft: "#fee2e2", gold: "#d97706", bg: "#fdf6f6" } },
      { id: "sunset", label: "theme.scheme.sunset", pal: { accent: "#c2410c", strong: "#9a3412", soft: "#ffedd5", gold: "#b45309", bg: "#fdf8f4" } },
      { id: "rose", label: "theme.scheme.rose", pal: { accent: "#be185d", strong: "#9d174d", soft: "#fce7f3", gold: "#d97706", bg: "#fdf5f8" } },
      { id: "midnight", label: "theme.scheme.midnight", pal: { accent: "#1E9BF0", strong: "#0E4A7C", soft: "#D6E9F8", gold: "#F08C3C", bg: "#0A1424" } },
    ];
    const layouts: Array<{ id: string; label: StrKey; desc: StrKey }> = [
      { id: "classic", label: "theme.layout.classic", desc: "theme.layout.classicD" },
      { id: "menu", label: "theme.layout.menu", desc: "theme.layout.menuD" },
      { id: "topsearch", label: "theme.layout.topsearch", desc: "theme.layout.topsearchD" },
      { id: "minimal", label: "theme.layout.minimal", desc: "theme.layout.minimalD" },
      { id: "wide", label: "theme.layout.wide", desc: "theme.layout.wideD" },
    ];
    const dirty = scheme !== (settings?.colorScheme ?? "navy") || layoutD !== (settings?.layoutDesign ?? "classic") || brandMode !== (settings?.headerBrandMode ?? "both");
    const liveTheme = settings?.storefrontTheme ?? "premium";
    return (
      <div>
        <section aria-label={t("theme.storeTitle")} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h4 className="font-display text-base font-bold text-[var(--text)]">🏪 {t("theme.storeTitle")}</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.storeSub")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className={`overflow-hidden rounded-xl border ${liveTheme === "premium" ? "border-[var(--accent)] ring-2 ring-[var(--accent)]" : "border-[var(--border)]"}`}>
              <div className="p-3" style={{ backgroundColor: "#FAF6EF" }}>
                <div className="flex items-center gap-1 rounded-md px-2 py-1.5" style={{ backgroundColor: "#232323" }}>
                  <span className="font-display text-xs font-extrabold text-white">sheinmart</span>
                  <span className="ml-auto h-2 w-2 rounded-full" style={{ backgroundColor: "#A67C2E" }} />
                </div>
                <div className="mt-2 rounded-md bg-white p-2 shadow-sm">
                  <div className="h-8 rounded" style={{ backgroundColor: "#EFE9D8" }} />
                  <div className="mt-1.5 text-[10px] font-bold text-[#292524]">Every category, honest prices</div>
                </div>
              </div>
              <div className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-[var(--text)]">{t("theme.premiumName")}</strong>
                  {liveTheme === "premium" && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-ink)]">{t("theme.active")}</span>}
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.premiumDesc")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {liveTheme !== "premium" && <button type="button" disabled={activateTheme.isPending} onClick={() => activateTheme.mutate("premium")} className={primaryBtn + " px-4 py-2 text-sm"}>{activateTheme.isPending ? t("theme.applying") : t("theme.activateBtn")}</button>}
                  {previewTheme === "fresh" && <button type="button" onClick={() => onPreviewTheme?.(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("theme.previewExit")}</button>}
                </div>
              </div>
            </div>
            <div className={`overflow-hidden rounded-xl border ${liveTheme === "fresh" ? "border-[var(--accent)] ring-2 ring-[var(--accent)]" : "border-[var(--border)]"}`}>
              <div className="p-3" style={{ backgroundColor: "#F4FAFA" }}>
                <div className="flex items-center gap-1 rounded-md bg-white px-2 py-1.5 shadow-sm">
                  <span className="text-xs font-extrabold" style={{ color: "#0E6E6E" }}>sheinmart</span>
                  <span className="ml-auto h-3 flex-1 max-w-16 rounded-full" style={{ backgroundColor: "#E9F4F4" }} />
                </div>
                <div className="mt-1.5 rounded px-2 py-1" style={{ backgroundColor: "#0E6E6E" }}>
                  <span className="text-[9px] font-bold text-white">Shop · Categories · Become a Seller</span>
                </div>
                <div className="mt-2 flex items-center gap-2 rounded-md p-2" style={{ backgroundColor: "#0E6E6E" }}>
                  <span className="text-[10px] font-bold leading-tight text-white">Find your everyday favorites</span>
                  <span className="ml-auto h-3 w-8 shrink-0 rounded-full" style={{ backgroundColor: "#FF6A4D" }} />
                </div>
              </div>
              <div className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-[var(--text)]">{t("theme.freshName")}</strong>
                  {liveTheme === "fresh" && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-ink)]">{t("theme.active")}</span>}
                  {previewTheme === "fresh" && liveTheme !== "fresh" && <span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-bold text-[var(--gold-ink)]">{t("theme.previewing")}</span>}
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.freshDesc")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {liveTheme !== "fresh" && <button type="button" onClick={() => { onPreviewTheme?.("fresh"); onBackToStore?.(); }} className={ghostBtn + " px-4 py-2 text-sm"}>{t("theme.previewBtn")}</button>}
                  {liveTheme !== "fresh" && <button type="button" disabled={activateTheme.isPending} onClick={() => activateTheme.mutate("fresh")} className={primaryBtn + " px-4 py-2 text-sm"}>{activateTheme.isPending ? t("theme.applying") : t("theme.activateBtn")}</button>}
                </div>
              </div>
            </div>
          </div>
          {themeErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {themeErr}</p>}
          {themeMsg && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {themeMsg}</p>}
        </section>
        <section aria-label={t("theme.title")} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h4 className="flex flex-wrap items-center gap-2 font-display text-base font-bold text-[var(--text)]">{t("theme.title")}</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.sub")}</p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="radiogroup" aria-label={t("theme.title")}>
            {schemes.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={scheme === s.id} aria-label={t(s.label)} onClick={() => { setSchemeDraft(s.id); setDesignOk(null); }} className={`overflow-hidden rounded-xl border text-left ${scheme === s.id ? "border-[var(--accent)] ring-2 ring-[var(--accent)]" : "border-[var(--border)]"}`}>
                {/* Mini storefront preview in the scheme's own palette */}
                <span aria-hidden className="block p-2" style={{ backgroundColor: s.pal.bg }}>
                  <span className="flex items-center gap-1 rounded-md px-1.5 py-1" style={{ backgroundColor: s.pal.accent }}>
                    <span className="h-1.5 w-6 rounded-full bg-white/90" />
                    <span className="ml-auto h-1.5 w-3 rounded-full" style={{ backgroundColor: s.pal.gold }} />
                  </span>
                  <span className="mt-1.5 block rounded-md bg-white p-1.5 shadow-sm">
                    <span className="block h-5 rounded" style={{ backgroundColor: s.pal.soft }} />
                    <span className="mt-1 flex items-center justify-between">
                      <span className="text-[10px] font-extrabold" style={{ color: s.pal.strong }}>₹999</span>
                      <span className="rounded px-1 py-px text-[8px] font-bold text-white" style={{ backgroundColor: s.pal.gold }}>-20%</span>
                    </span>
                    <span className="mt-1 block rounded py-0.5 text-center text-[8px] font-bold text-white" style={{ backgroundColor: s.pal.accent }}>Add to Cart</span>
                  </span>
                </span>
                <span className={`block px-2 py-1.5 text-xs font-bold ${scheme === s.id ? "bg-[var(--accent-soft)] text-[var(--text)]" : "bg-[var(--surface)] text-[var(--text)]"}`}>{scheme === s.id ? "● " : "○ "}{t(s.label)}</span>
              </button>
            ))}
          </div>
        </section>
        <section aria-label={t("theme.layoutTitle")} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h4 className="font-display text-base font-bold text-[var(--text)]">🖥️ {t("theme.layoutTitle")}</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.layoutSub")}</p>
          <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label={t("theme.layoutTitle")}>
            {layouts.map((l) => (
              <button key={l.id} type="button" role="radio" aria-checked={layoutD === l.id} aria-label={t(l.label)} onClick={() => { setLayoutDraft(l.id); setDesignOk(null); }} className={`rounded-xl border px-4 py-3 text-left ${layoutD === l.id ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                <span className="flex items-start gap-3">
                  {/* Mini wireframe of the layout */}
                  <span aria-hidden className="mt-0.5 block w-16 shrink-0 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg)]">
                    {l.id === "classic" && (<>
                      <span className="block h-2.5 bg-[var(--accent)]" />
                      <span className="block h-6" />
                      <span className="flex justify-around border-t border-[var(--border)] bg-[var(--surface)] py-0.5"><span className="h-1 w-1 rounded-full bg-[var(--accent)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /></span>
                    </>)}
                    {l.id === "menu" && (<>
                      <span className="flex items-center gap-1 bg-[var(--accent)] px-1 py-0.5"><span className="text-[7px] leading-none text-[var(--accent-ink)]">☰</span><span className="h-1.5 flex-1 rounded-full bg-white/85" /></span>
                      <span className="block h-8" />
                    </>)}
                    {l.id === "topsearch" && (<>
                      <span className="block h-1.5 bg-[var(--accent)]" />
                      <span className="block px-1 py-0.5"><span className="block h-2 rounded-full border border-[var(--dim)] bg-[var(--surface)]" /></span>
                      <span className="block h-4" />
                      <span className="flex justify-around border-t border-[var(--border)] bg-[var(--surface)] py-0.5"><span className="h-1 w-1 rounded-full bg-[var(--accent)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /><span className="h-1 w-1 rounded-full bg-[var(--dim)]" /></span>
                    </>)}
                  </span>
                  <span>
                    <span className="font-display text-sm font-bold text-[var(--text)]">{layoutD === l.id ? "● " : "○ "}{t(l.label)}</span>
                    <span className="mt-0.5 block text-sm text-[var(--dim)]">{t(l.desc)}</span>
                  </span>
                </span>
              </button>
            ))}
          </div>
          {designErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {designErr}</p>}
          {designOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {designOk}</p>}
          <button type="button" aria-label="Apply theme and design to the whole store" disabled={!dirty || saveDesign.isPending} onClick={() => saveDesign.mutate()} className={goldBtn + " mt-4"}>
            {saveDesign.isPending ? t("theme.applying") : `✓ ${t("adm.saveSettings")}`}
          </button>
        </section>
        <section aria-label={t("theme.logoTitle")} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h4 className="font-display text-base font-bold text-[var(--text)]">🖼️ {t("theme.logoTitle")}</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.logoSub")}</p>
          {settings?.headerLogoUrl ? (
            <div className="mt-3 flex items-center gap-3">
              <img src={settings.headerLogoUrl} alt="" className="h-14 w-14 rounded-xl border border-[var(--border)] object-contain" />
              <span className="text-sm font-semibold text-[var(--text)]">{t("theme.logoCurrent")}</span>
            </div>
          ) : (
            <p className="mt-3 text-sm text-[var(--dim)]">{t("theme.logoNone")}</p>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <label className="text-sm font-semibold text-[var(--text)]">{t("theme.logoUpload")}</label>
            <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml" onChange={(e) => { setLogoFile(e.target.files?.[0] ?? null); setLogoErr(null); setLogoMsg(null); }} className="text-sm text-[var(--text)]" />
            <button type="button" disabled={!logoFile || saveLogo.isPending} onClick={() => void uploadLogoFile()} className={primaryBtn + " w-fit px-4 py-2 text-sm"}>{saveLogo.isPending ? t("theme.logoSaving") : t("theme.logoUploadBtn")}</button>
            <label className="mt-2 text-sm font-semibold text-[var(--text)]">{t("theme.logoUrlLabel")}</label>
            <input type="url" value={logoUrlDraft} onChange={(e) => { setLogoUrlDraft(e.target.value); setLogoErr(null); setLogoMsg(null); }} placeholder={t("theme.logoUrlPh")} className={inputCls} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saveLogo.isPending} onClick={() => { if (!logoUrlDraft.trim()) { setLogoErr(t("theme.logoUrlEmpty")); return; } saveLogo.mutate({ mode: "url", imageUrl: logoUrlDraft.trim() }); }} className={primaryBtn + " px-4 py-2 text-sm"}>{t("theme.logoSaveUrl")}</button>
              {settings?.headerLogoUrl && <button type="button" disabled={saveLogo.isPending} onClick={() => saveLogo.mutate({ mode: "remove" })} className={ghostBtn + " px-4 py-2 text-sm"}>{t("theme.logoRemove")}</button>}
            </div>
          </div>
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <span className="text-sm font-semibold text-[var(--text)]">{t("theme.brandTitle")}</span>
            <p className="mt-1 text-sm text-[var(--dim)]">{t("theme.brandSub")}</p>
            <div className="mt-2 flex flex-col gap-2" role="radiogroup" aria-label={t("theme.brandTitle")}>
              {([
                ["both", "theme.brandBoth"],
                ["logo", "theme.brandLogo"],
                ["text", "theme.brandText"],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={brandMode === id} onClick={() => { setBrandModeDraft(id); setDesignOk(null); }} className={`rounded-xl border px-4 py-2.5 text-left text-sm font-semibold ${brandMode === id ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                  {brandMode === id ? "● " : "○ "}{t(label)}
                </button>
              ))}
            </div>
            {brandMode === "logo" && !settings?.headerLogoUrl && (
              <p className="mt-2 text-sm text-[var(--dim)]">{t("theme.brandLogoNote")}</p>
            )}
            <button type="button" disabled={saveDesign.isPending} onClick={() => saveDesign.mutate()} className={goldBtn + " mt-3"}>
              {saveDesign.isPending ? t("theme.applying") : `✓ ${t("adm.saveSettings")}`}
            </button>
            {designErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {designErr}</p>}
            {designOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {designOk}</p>}
          </div>
          {logoErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {logoErr}</p>}
          {logoMsg && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {logoMsg}</p>}
        </section>
      </div>
    );
  }

  function renderResetRequests(filterRole: string | null, titleKey: "adm.resetRequests") {
    const all = resetRequests.data?.requests ?? [];
    const list = filterRole ? all.filter((r) => r.accountRole === filterRole) : all;
    const canManage = resetRequests.data?.viewerCanManageOthers ?? false;
    return (
      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="flex flex-wrap items-center gap-2 font-display font-bold text-[var(--text)]">{t(titleKey)} ({list.filter((r) => r.status === "pending").length} pending)
          {list.filter((r) => r.status === "pending").length > 0 && <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-[var(--alert-ink)]">{list.filter((r) => r.status === "pending").length}</span>}
        </h4>
        <p className="mt-1 text-xs leading-snug text-[var(--dim)]">{t("adm.resetRequestsSub")}</p>
        {resetReqOk && <p role="status" className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {resetReqOk}</p>}
        {resetCopyMsg && <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"><p className="text-sm break-words">{resetCopyMsg}</p><button type="button" className="mt-2 rounded-full bg-[var(--navy)] px-4 py-1.5 text-sm font-bold text-white" onClick={() => { void navigator.clipboard?.writeText(resetCopyMsg); }}>Copy message for WhatsApp / Email</button></div>}
        {resetReqErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {resetReqErr}</p>}
        {list.length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noResetRequests")}</p> : (
          <div className="mt-3 flex flex-col gap-2">
            {list.map((r) => {
              const blocked = r.accountRole === "admin" && !canManage;
              const draft = resetPwDraft[r.id] ?? { newPassword: "", confirmPassword: "" };
              return (
                <div key={r.id} onClick={() => { if (newResetIdSet.has(r.id)) markSeen.mutate({ kind: "reset", refId: r.id }); }} className={`rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm ${newResetIdSet.has(r.id) ? "border-[var(--gold)] ring-1 ring-[var(--gold)]/60" : "border-[var(--border)]"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[var(--text)]">{r.name}</strong>
                    <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-semibold capitalize">{r.accountRole}</span>
                    <StatusBadge status={r.status === "pending" ? "pending" : "completed"} />
                    {newResetIdSet.has(r.id) && <NewBadge />}
                    <span className="ml-auto text-xs text-[var(--dim)]">{new Date(r.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--dim)]">{r.email ?? ""}{r.phone ? ` · ${fmtPhone(r.phone, null)}` : ""}</p>
                  {(r.storeNameEntered || r.accountStoreName) && <p className="mt-0.5 text-xs text-[var(--dim)]">{t("adm.storeEntered")}: <strong className="text-[var(--text)]">{r.storeNameEntered || "—"}</strong> · {t("adm.storeOnRecord")}: <strong className="text-[var(--text)]">{r.accountStoreName ?? "—"}</strong></p>}
                  {r.status === "pending" && (blocked ? (
                    <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-2 py-1.5 text-xs text-[var(--dim)]">You do not have permission to do this.</p>
                  ) : resetOpenId === r.id ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <Field label={t("cp.new")}><span className="flex gap-1"><input type={showTypedPw ? "text" : "password"} value={draft.newPassword} onChange={(e) => setResetPwDraft({ ...resetPwDraft, [r.id]: { ...draft, newPassword: e.target.value } })} className={inputCls} aria-label={`New password for ${r.name}`} /><button type="button" aria-label="Show or hide the new password while typing" onClick={() => setShowTypedPw(!showTypedPw)} className="shrink-0 rounded-lg border border-[var(--border)] px-2.5">{showTypedPw ? aEyeOff : aEye}</button></span></Field>
                      <Field label={t("cp.confirm")}><input type="password" autoComplete="new-password" value={draft.confirmPassword} onChange={(e) => setResetPwDraft({ ...resetPwDraft, [r.id]: { ...draft, confirmPassword: e.target.value } })} className={inputCls} aria-label={`Confirm new password for ${r.name}`} /></Field>
                      <div className="flex flex-wrap gap-2 sm:col-span-2">
                        <button type="button" aria-label={`Complete password reset for ${r.name}`} disabled={completeReset.isPending} onClick={() => { if (!draft.newPassword || draft.newPassword.length < 8) { setResetReqErr(t("adm.val.newPwShort")); return; } if (draft.confirmPassword !== draft.newPassword) { setResetReqErr(t("adm.val.confirmMismatch")); return; } setResetReqErr(null); completeReset.mutate({ requestId: r.id, newPassword: draft.newPassword }); }} className={primaryBtn + " px-3 py-1.5 text-xs"}>{t("adm.resetPwAction")}</button>
                        <button type="button" aria-label={`Cancel password reset for ${r.name}`} onClick={() => setResetOpenId(null)} className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("adm.cancel")}</button>
                      </div>
                    </div>
                  ) : (r as any).hasNewPassword ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[var(--success-bg)] px-2 py-0.5 text-xs font-bold text-[var(--success-text)]">Client chose a new password</span>
                      <button type="button" aria-label={`Approve password reset for ${r.name}`} disabled={completeReset.isPending} onClick={() => { setResetReqErr(null); completeReset.mutate({ requestId: r.id, newPassword: "" }); }} className={primaryBtn + " px-3 py-1.5 text-xs"}>✓ Approve &amp; Apply</button>
                      <button type="button" aria-label={`Set a different password for ${r.name}`} onClick={() => { setResetOpenId(r.id); setResetReqErr(null); setResetReqOk(null); }} className={ghostBtn + " px-3 py-1.5 text-xs"}>Set different password</button>
                    </div>
                  ) : (
                    <button type="button" aria-label={`Reset password for ${r.name}`} onClick={() => { setResetOpenId(r.id); setResetReqErr(null); setResetReqOk(null); }} className={primaryBtn + " mt-2 px-3 py-1.5 text-xs"}>{t("adm.resetPwAction")}</button>
                  ))}
                  {resetDeleteId === r.id ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-rose-700">{t("adm.deleteResetQ")}</span>
                      <button type="button" aria-label={`Confirm delete reset request for ${r.name}`} disabled={deleteResetReq.isPending} onClick={() => deleteResetReq.mutate(r.id)} className="rounded-md bg-rose-600 px-2 py-1 text-xs font-bold text-white disabled:opacity-50">{t("adm.confirmDelete")}</button>
                      <button type="button" aria-label={`Cancel delete reset request for ${r.name}`} onClick={() => setResetDeleteId(null)} className="text-xs font-semibold text-[var(--dim)]">{t("adm.cancel")}</button>
                    </div>
                  ) : (
                    <button type="button" aria-label={`Delete reset request record for ${r.name}`} onClick={() => { setResetDeleteId(r.id); setResetReqErr(null); setResetReqOk(null); }} className="mt-2 block text-xs font-bold text-rose-600">{t("adm.deleteReset")}</button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (!user) return <EmptyState title={t("adm.signInT")} text={t("adm.signInD")} />;
  if (user.role !== "admin") return <EmptyState title={t("adm.title")} text={t("adm.onlyAdmin")} />;
  if (overview.isPending) return <p className="py-10 text-center text-[var(--dim)]">{t("adm.loading")}</p>;
  if (overview.isError) return <p className="py-10 text-center text-[var(--dim)]">{t("adm.loadError")}</p>;
  const ov = overview.data!;
  const apps = applications.data?.applications ?? [];
  // Wallet seller search: with many sellers the wallet cards stack into a
  // long scroll, so the admin can type a store/seller name and jump straight
  // to that wallet instead of scrolling to find it.
  const walletApps = apps.filter((a) => { const q = walletSearch.trim().toLowerCase(); if (!q) return true; return (a.storeName ?? "").toLowerCase().includes(q) || a.name.toLowerCase().includes(q); });
  // Sellers + Customers search: same "find a name without scrolling" fix as
  // the Wallet — both lists grow into long card stacks as sellers/clients grow.
  const sellerApps = apps.filter((a) => { const q = sellerSearch.trim().toLowerCase(); if (!q) return true; return (a.storeName ?? "").toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || (a.email ?? "").toLowerCase().includes(q) || (a.phone ?? "").toLowerCase().includes(q) || (a.city ?? "").toLowerCase().includes(q); });
  const userList = ov.users.filter((u) => { const q = userSearch.trim().toLowerCase(); if (!q) return true; return u.name.toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q) || (u.phone ?? "").toLowerCase().includes(q) || (u.storeName ?? "").toLowerCase().includes(q); });
  const pendingSellerCount = apps.filter((a) => a.verificationStatus === "pending").length;
  const selectedSeller = apps.find((a) => a.id === selectedSellerId) ?? null;
  const selectedSellerPicks = (sellerProductsList.data?.rows ?? []).filter((r) => r.sellerId === selectedSellerId);
  const selectedBuyer = ov.users.find((u) => u.id === selectedBuyerId && u.role === "buyer") ?? null;
  const selectedBuyerOrders = selectedBuyer ? ov.orders.filter((o) => o.buyerId === selectedBuyer.id) : [];
  const sellersCount = ov.users.filter((u) => u.role === "seller").length;
  // Order totals by status — computed from the same real orders list the
  // Admin Orders section shows, so the counts always match the records
  // and update the moment any status changes.
  const newOrderIdSet = new Set(activity.data?.newOrderIds ?? []);
  const newWalletIdSet = new Set(activity.data?.newWalletIds ?? []);
  // Every admin order list reads from this, not raw ov.orders: an
  // unseen (new) order always lands at the top of its list as a NEW
  // item, then newest first — so a fresh notification is never buried.
  const ordersNewFirst = [...ov.orders].sort((a, b) => {
    const an = newOrderIdSet.has(a.id) ? 1 : 0;
    const bn = newOrderIdSet.has(b.id) ? 1 : 0;
    if (an !== bn) return bn - an;
    return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  });
  const ordCounts = {
    total: ov.orders.length,
    completed: ov.orders.filter((o) => o.status === "Delivered").length,
    pending: ov.orders.filter((o) => o.status === "Pending" || o.status === "Confirmed").length,
    shipped: ov.orders.filter((o) => o.status === "Shipped").length,
    cancelled: ov.orders.filter((o) => o.status === "Cancelled").length,
  };
  // Dashboard delta lines (preview style, real data only): orders
  // carry createdAt, so a true last-7-days vs prior-7-days % change
  // is computable; products and users carry no usable date in the
  // overview payload, so those cards get honest count sub-lines
  // instead of a % line. Seller applications do carry createdAt.
  const dayMs = 86400000;
  const nowMs = Date.now();
  const inLast7 = (iso?: string | null) => { if (!iso) return false; const ms = new Date(iso).getTime(); return ms > nowMs - 7 * dayMs && ms <= nowMs; };
  const inPrior7 = (iso?: string | null) => { if (!iso) return false; const ms = new Date(iso).getTime(); return ms > nowMs - 14 * dayMs && ms <= nowMs - 7 * dayMs; };
  const ordersLast7 = ov.orders.filter((o) => inLast7(o.createdAt)).length;
  const ordersPrior7 = ov.orders.filter((o) => inPrior7(o.createdAt)).length;
  const ordersDeltaPct = ordersPrior7 > 0 ? Math.round(((ordersLast7 - ordersPrior7) / ordersPrior7) * 100) : null;
  const sellersNew7 = (applications.data?.applications ?? []).filter((a) => inLast7(a.createdAt)).length;
  const productCategoryCount = [...new Set((products.data?.products ?? []).map((pr) => pr.category))].length;
  // The same buckets as lists, for the stat-card filter — predicates
  // deliberately identical to ordCounts, so a card's number always
  // equals the number of orders its click shows.
  const ordersByCard = {
    new: ordersNewFirst.filter((o) => newOrderIdSet.has(o.id)),
    pending: ordersNewFirst.filter((o) => o.status === "Pending" || o.status === "Confirmed"),
    shipment: ordersNewFirst.filter((o) => o.status === "Shipped"),
    completed: ordersNewFirst.filter((o) => o.status === "Delivered"),
  };
  const sellerInfoByOrder = new Map((ov.orderSellerInfo ?? []).map((x) => [x.orderId, x]));
  const deletedByOrder = new Map((ov.orderDeletedInfo ?? []).map((x) => [x.orderId, x]));
  const buyerStatById = new Map((ov.buyerStats ?? []).map((x) => [x.userId, x]));
  const actCounts = activity.data?.counts ?? { orders: 0, chats: 0, wallet: 0, tickets: 0, resets: 0, total: 0 };
  const newTicketIdSet = new Set(activity.data?.newTicketIds ?? []);
  const newResetIdSet = new Set(activity.data?.newResetIds ?? []);
  const awaitingChat = new Set((chatThreads.data?.threads ?? []).filter((x) => x.awaitingReply).map((x) => x.userId));
  // --- Admin → Orders, grouped by SHOP (seller store) --------------------
  // The primary list is the store's REGISTERED SELLERS: one row per
  // shop, shop/store name first. Every order belongs to exactly ONE
  // shop — its primary seller, resolved on the server (orderSellerInfo
  // primarySellerId) — so the per-shop counts always add up to the
  // global counts above and an order can never appear under two shops
  // or under a nameless group. Admin-sent orders are no exception:
  // they sit under the shop they were sent to, and the order itself
  // keeps its settled "Order by Customer" label. Orders with no
  // seller on record at all collect under one clearly labelled
  // "Unassigned orders" row — never a blank group. Shops with no
  // orders yet still get a row ("No orders yet") and sort last.
  type OrdersShopGroup = {
    key: string;
    sellerId: number;
    shopName: string;
    sellerName: string;
    loginId: string;
    contact: string;
    isDeleted: boolean;
    isUnassigned: boolean;
    orders: Order[];
    total: number;
    pending: number;
    shipment: number;
    completed: number;
    cancelled: number;
    latestAt: string | null;
    newCount: number;
  };
  const orderShopKey = (o: Order): string => {
    const pid = sellerInfoByOrder.get(o.id)?.primarySellerId ?? 0;
    return pid > 0 ? `shop-${pid}` : "unassigned";
  };
  const ordersByShop: OrdersShopGroup[] = (() => {
    const map = new Map<string, OrdersShopGroup>();
    const blank = (): Omit<OrdersShopGroup, "key" | "sellerId" | "shopName" | "sellerName" | "loginId" | "contact" | "isDeleted" | "isUnassigned"> => ({ orders: [], total: 0, pending: 0, shipment: 0, completed: 0, cancelled: 0, latestAt: null, newCount: 0 });
    // One row per registered seller, even before they have any order.
    for (const u of ov.users) {
      if (u.role !== "seller") continue;
      map.set(`shop-${u.id}`, {
        key: `shop-${u.id}`,
        sellerId: u.id,
        shopName: u.storeName?.trim() || u.name,
        sellerName: u.name,
        loginId: u.email ?? (u.phone ? fmtPhone(u.phone, u.country) : `Seller #${u.id}`),
        contact: [u.email ?? null, u.phone ? fmtPhone(u.phone, u.country) : null].filter(Boolean).join(" · "),
        isDeleted: false,
        isUnassigned: false,
        ...blank(),
      });
    }
    for (const o of ordersNewFirst) {
      const key = orderShopKey(o);
      let g = map.get(key);
      if (!g) {
        if (key === "unassigned") {
          g = { key, sellerId: 0, shopName: t("aord.unassignedTitle"), sellerName: "", loginId: "", contact: "", isDeleted: false, isUnassigned: true, ...blank() };
        } else {
          // A shop that only survives in the order's snapshot (the
          // seller account was deleted) — named from that snapshot.
          const info = sellerInfoByOrder.get(o.id);
          const pid = info?.primarySellerId ?? 0;
          g = {
            key,
            sellerId: pid,
            shopName: info?.primaryStoreName?.trim() || info?.primarySellerName || `Seller #${pid}`,
            sellerName: info?.primarySellerName ?? "",
            loginId: info?.primaryLoginId || `Seller #${pid}`,
            contact: info?.primaryContact ?? "",
            isDeleted: info?.primaryDeleted ?? false,
            isUnassigned: false,
            ...blank(),
          };
        }
        map.set(key, g);
      }
      g.orders.push(o);
      g.total += 1;
      if (o.status === "Pending" || o.status === "Confirmed") g.pending += 1;
      else if (o.status === "Shipped") g.shipment += 1;
      else if (o.status === "Delivered") g.completed += 1;
      else if (o.status === "Cancelled") g.cancelled += 1;
      if (!g.latestAt || o.createdAt > g.latestAt) g.latestAt = o.createdAt;
      if (newOrderIdSet.has(o.id)) g.newCount += 1;
    }
    // Shops with unseen (new) orders first, then shops with
    // Shipment orders waiting for approval, then by latest order
    // date; shops with no orders yet sort last.
    return [...map.values()].sort((a, b) => {
      const aHas = a.total > 0 ? 1 : 0;
      const bHas = b.total > 0 ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;
      if (aHas === 0) return a.shopName.localeCompare(b.shopName);
      const nw = (b.newCount > 0 ? 1 : 0) - (a.newCount > 0 ? 1 : 0);
      if (nw !== 0) return nw;
      const ship = (b.shipment > 0 ? 1 : 0) - (a.shipment > 0 ? 1 : 0);
      if (ship !== 0) return ship;
      return (b.latestAt ?? "").localeCompare(a.latestAt ?? "");
    });
  })();
  const ordersSearchQ = ordersSearch.trim().toLowerCase();
  const filteredShopGroups = ordersSearchQ
    ? ordersByShop.filter((g) => g.shopName.toLowerCase().includes(ordersSearchQ) || g.sellerName.toLowerCase().includes(ordersSearchQ) || g.loginId.toLowerCase().includes(ordersSearchQ))
    : ordersByShop;
  const selectedShopGroup = ordersShopKey ? ordersByShop.find((g) => g.key === ordersShopKey) ?? null : null;
  // ONE renderer for an Admin order row (card + fulfilling seller + status
  // control + Shipment Approve / Return). The by-shop view and the
  // flat "view all" list both use it, so the actions and the data are
  // literally the same — an Approve here lands everywhere at once. In
  // the by-shop view the BUYER's name is shown explicitly on the row.
  const renderAdminOrderRow = (o: Order, opts?: { showBuyer?: boolean; hideSellerStrip?: boolean }) => {
    const info = sellerInfoByOrder.get(o.id);
    const delInfo = deletedByOrder.get(o.id);
    const pend = o.status === "Pending" || o.status === "Confirmed";
    const isNewOrder = newOrderIdSet.has(o.id);
    const shopName = info?.primaryStoreName?.trim() || info?.primarySellerName || info?.sellerNames || "Main Store";
    const canNotice = (info?.primarySellerId ?? 0) > 0 && !info?.primaryDeleted;
    const noticeKey = `order-${o.id}`;
    return (
      <div key={o.id} onClick={() => { if (isNewOrder) markSeen.mutate({ kind: "order", refId: o.id }); }} className={pend ? "rounded-xl ring-1 ring-[var(--alert)]/60" : isNewOrder ? "rounded-xl ring-2 ring-[var(--gold)]" : ""}>
        {o.paymentStatus === "pending" ? (
          <p className="rounded-t-xl bg-[var(--gold)] px-3 py-1.5 text-xs font-bold text-[var(--gold-ink)]">{t("paygate.title")} — {t("paygate.under")}</p>
        ) : pend && <p className="rounded-t-xl bg-[var(--alert-bg)] px-3 py-1.5 text-xs font-bold text-[var(--alert)]">● {t("sd.pendingShipment")} — {t("notif.pendingAlert")}</p>}
        {!opts?.hideSellerStrip && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 pt-2 text-sm">
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-extrabold text-[var(--accent)]">{shopName.charAt(0).toUpperCase()}</span>
            <strong className="font-display text-[var(--text)]">{shopName}</strong>
            {info?.primarySellerName && info.primarySellerName !== shopName && <span className="text-xs text-[var(--dim)]">{info.primarySellerName}</span>}
            {info && <span className="ml-auto text-xs text-[var(--dim)]">{t("fin.profit")}: <strong className="text-emerald-600">{fmt(info.profit)}</strong></span>}
          </p>
        )}
        {isNewOrder && <p className="flex items-center gap-2 px-1 pt-1.5"><NewBadge /><span className="text-xs font-bold text-[var(--text)]">{t("act.title")}</span></p>}
        <OrderCard order={o} codActor={{ role: "admin", id: user.id }} />
        {info && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[13px] text-[var(--dim)]">
            <span>Seller pays: <strong className="font-display text-[var(--text)]">{fmtExact(info.payable ?? Math.max(0, o.total - info.profit))}</strong></span>
            <span>Profit: <strong className="font-display text-emerald-600">+{fmtExact(info.profit)}</strong></span>
            {info.walletBalance != null && <span className="ml-auto">Wallet: <strong className="font-display text-[var(--accent)]">{fmtExact(info.walletBalance)}</strong></span>}
          </p>
        )}
        {o.hasPaymentProof && <div className="px-1 pt-1.5"><OrderPaymentProofView orderId={o.id} adminId={user.id} /></div>}
        {opts?.showBuyer && <p className="px-1 pt-1 text-xs text-[var(--dim)]">{t("aord.buyerWord")}: <strong className="text-[var(--text)]">{o.customerName}</strong>{o.phone ? ` · ${o.phone}` : ""}</p>}
        {(delInfo?.sellerDeleted || delInfo?.buyerDeleted) && <p className="px-1 pt-1 text-xs text-[var(--dim)]">{delInfo?.sellerDeleted ? `⚠ ${t("del.sellerNote")}` : ""}{delInfo?.buyerDeleted ? ` · ⚠ ${t("del.buyerNote")}` : ""}</p>}
        {o.paymentStatus === "pending" ? (
          <div className="px-1 pb-1">{renderPaymentGate(o)}</div>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-2 px-1 pb-1">
            <label htmlFor={`status-${o.id}`} className="text-xs font-medium text-[var(--dim)]">{t("adm.statusWord")}</label>
            <select id={`status-${o.id}`} disabled={setStatus.isPending || reviewShip.isPending} value={o.status} aria-label={`Change status of order ${o.id}`} onChange={(e) => { const st = e.target.value as (typeof ORDER_STATUSES)[number]; if (st === "Delivered" || st === "Cancelled") { e.stopPropagation(); setOrderActionOk(null); setReviewErr(null); setOrderActionConfirm({ orderId: o.id, sellerName: shopName, total: o.total, profit: info?.profit ?? null, action: "status", status: st }); } else setStatus.mutate({ orderId: o.id, status: st }); }} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm">{ORDER_STATUSES.map((s) => (<option key={s}>{s}</option>))}</select>
            {canNotice && (
              <button type="button" aria-label={`Send notice for order ${o.id} to ${shopName}`} aria-expanded={noticeOpenOrderId === o.id} onClick={(e) => { e.stopPropagation(); setNoticeResult(null); setNoticeOpenOrderId(noticeOpenOrderId === o.id ? null : o.id); }} className="ml-auto rounded-full border border-[var(--gold)]/70 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">{(info as any)?.noticeCount > 0 ? `⚠ Send Notice · ${(info as any).noticeCount} sent` : "⚠ Send Notice"}</button>
            )}
          </div>
        )}
        {canNotice && noticeOpenOrderId === o.id && (
          <div className="mx-1 mb-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" onClick={(e) => e.stopPropagation()}>
            <p className="text-xs font-bold text-[var(--text)]">Notice to {shopName} — Order #{o.id}</p>
            {(info as any)?.noticeCount > 0 ? <p className="mt-1.5 rounded-lg bg-[var(--amber-bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text)]">✓ {(info as any).noticeCount} notice{(info as any).noticeCount > 1 ? "s" : ""} already sent for this order{(info as any).lastNoticeAt ? ` · last ${new Date((info as any).lastNoticeAt).toLocaleString()}` : ""}{(info as any).lastNoticeMessage ? <span className="mt-0.5 block font-normal text-[var(--dim)]">“{(info as any).lastNoticeMessage}”</span> : null}</p> : <p className="mt-1 text-[11px] font-semibold text-[var(--dim)]">No notice sent for this order yet.</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {([
                ["⚠ Order late — deliver today", `Warning: Order #${o.id} is late. Please deliver / complete it today. If there is any problem, contact Customer Service now.`],
                ["Please complete your pending order", `Notice: Order #${o.id} is still pending. Please complete it as soon as possible.`],
                ["Complete your order before withdrawal", `Notice: Please complete Order #${o.id} first. Withdrawal will be processed after the order is completed.`],
                ["⚠ Final warning — account freeze", `Final warning: Order #${o.id} is still not completed. Please complete it immediately, otherwise your account will be frozen and withdrawals will be stopped until the order is completed.`],
                ["Account will be frozen if delayed", `Warning: If Order #${o.id} is not completed quickly, your account will be frozen. Please complete the order now or contact Customer Service immediately.`],
              ] as Array<[string, string]>).map(([label, msg]) => (
                <button key={label} type="button" disabled={sendNotice.isPending} onClick={() => { setNoticeResult(null); setNoticeConfirm({ sellerId: info!.primarySellerId, sellerName: shopName, message: msg, orderId: o.id, key: noticeKey }); }} className="rounded-full border border-[var(--gold)]/70 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">{label}</button>
              ))}
              {pend && <button type="button" aria-label={`Start freeze timer for order ${o.id}`} onClick={() => setFreezeConfirm({ sellerId: info!.primarySellerId, name: info!.primarySellerName || shopName, storeName: shopName, mode: "timer", hours: "24", reason: "", orderId: o.id })} className="rounded-full bg-rose-600 px-3 py-1.5 text-xs font-bold text-white">{t("freeze.timerBtn")} · #{o.id}</button>}
              {pend && <button type="button" aria-label={`Freeze seller for order ${o.id}`} onClick={() => setFreezeConfirm({ sellerId: info!.primarySellerId, name: info!.primarySellerName || shopName, storeName: shopName, mode: "freeze", hours: "24", reason: "", orderId: o.id })} className="rounded-full bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">{t("freeze.btn")}</button>}
            </div>
            <textarea value={noticeDraft[o.id] ?? ""} onChange={(e) => setNoticeDraft({ ...noticeDraft, [o.id]: e.target.value })} rows={2} placeholder={t("notice.generalPh")} className={inputCls + " mt-2.5"} aria-label={`Custom notice for order ${o.id}`} />
            <button type="button" disabled={sendNotice.isPending || (noticeDraft[o.id] ?? "").trim().length < 5} onClick={() => { setNoticeResult(null); setNoticeConfirm({ sellerId: info!.primarySellerId, sellerName: shopName, message: `Order #${o.id}: ${(noticeDraft[o.id] ?? "").trim()}`, orderId: o.id, key: noticeKey }); }} className={primaryBtn + " mt-2 px-3 py-2 text-xs disabled:opacity-50"}>{t("notice.send")}</button>
          </div>
        )}
        {noticeResult?.key === noticeKey && (noticeResult.ok
          ? <p role="status" className="mx-1 mb-1 flex items-center justify-between gap-3 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white"><span>✓ {noticeResult.text}</span><button type="button" aria-label="Dismiss" onClick={() => setNoticeResult(null)} className="shrink-0 rounded-full bg-white/20 px-2 py-0.5">×</button></p>
          : <p role="alert" className="mx-1 mb-1 text-sm font-semibold text-rose-600">⚠ {noticeResult.text}</p>)}
        {o.status === "Shipped" && (
          <div className="mt-2 flex flex-wrap items-center gap-2 px-1 pb-1">
            <span className="rounded-full bg-[var(--amber-bg)] px-2 py-1 text-[11px] font-bold text-[var(--text)]">⏳ {t("sord.waitingApproval")}</span>
            <button type="button" aria-label={`Approve shipment and complete order ${o.id}`} disabled={reviewShip.isPending} onClick={(e) => { e.stopPropagation(); setOrderActionOk(null); setReviewErr(null); setOrderActionConfirm({ orderId: o.id, sellerName: shopName, total: o.total, profit: info?.profit ?? null, action: "approve" }); }} className={goldBtn + " px-3 py-1.5 text-xs"}>✅ {t("sord.approveBtn")}</button>
            <button type="button" aria-label={`Return order ${o.id} to pending`} disabled={reviewShip.isPending} onClick={(e) => { e.stopPropagation(); setOrderActionOk(null); setReviewErr(null); setOrderActionConfirm({ orderId: o.id, sellerName: shopName, total: o.total, profit: info?.profit ?? null, action: "return" }); }} className={ghostBtn + " px-3 py-1.5 text-xs"}>↩ {t("sord.returnPending")}</button>
          </div>
        )}
      </div>
    );
  };
  // Flat order lists (Pending / Shipment / Completed / All) grouped
  // under a clear seller section header, so kis ka order hai is
  // instant clear — never a mixed pile.
  const renderOrdersGroupedBySeller = (list: Order[]) => {
    const groups = ordersByShop
      .map((g) => ({ g, orders: list.filter((o) => orderShopKey(o) === g.key) }))
      .filter((x) => x.orders.length > 0);
    const groupedIds = new Set(groups.flatMap((x) => x.orders.map((o) => o.id)));
    const rest = list.filter((o) => !groupedIds.has(o.id));
    return (
      <div className="mt-3 flex flex-col gap-5">
        {groups.map(({ g, orders }) => (
          <section key={g.key} aria-label={g.shopName}>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2">
              <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-display text-sm font-extrabold text-[var(--accent)]">{g.shopName.charAt(0).toUpperCase()}</span>
              <span className="min-w-0">
                <strong className="block truncate font-display text-base leading-tight text-[var(--text)]">{g.shopName}</strong>
                {g.sellerName && g.sellerName !== g.shopName && <span className="block truncate text-xs text-[var(--dim)]">{g.sellerName}</span>}
              </span>
              <span className="ml-auto flex flex-wrap gap-1.5">
                {g.pending > 0 && <span className="rounded-full bg-[var(--alert-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--alert)]">📦 {t("sord.secPending")}: {g.pending}</span>}
                <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--text)]">{orders.length} {orders.length === 1 ? "order" : "orders"}</span>
              </span>
            </div>
            <div className="mt-2 grid gap-3 xl:grid-cols-2 xl:items-start">{orders.map((o) => renderAdminOrderRow(o, { hideSellerStrip: true }))}</div>
          </section>
        ))}
        {rest.length > 0 && <div className="grid gap-3 xl:grid-cols-2 xl:items-start">{rest.map((o) => renderAdminOrderRow(o))}</div>}
      </div>
    );
  };
  type ActEvent = ApiResponse<typeof api, "adminActivityFeed">["events"][number];
  function openActivity(ev: ActEvent) {
    markSeen.mutate({ kind: ev.kind, refId: ev.refId });
    if (ev.kind === "order") {
      // Open the Orders section on THAT order's shop, not the old
      // flat mix — the order is right there in its shop's own list.
      const ord = ov.orders.find((o) => o.id === ev.refId);
      if (ord) { setOrdersShopKey(orderShopKey(ord)); setOrdersShowAll(false); }
      setSection("orders");
    }
    else if (ev.kind === "wallet") setSection("wallet");
    else if (ev.kind === "ticket") setSection("support");
    else if (ev.kind === "reset") setSection(ev.customerRole === "seller" ? "sellers" : ev.customerRole === "buyer" ? "users" : "support");
    else if (ev.kind === "chat") {
      if (ev.customerRole === "seller" && ev.userId !== null) { setSection("sellers"); setSelectedSellerId(ev.userId); setSellerTab("chat"); }
      else if (ev.userId !== null) { setSection("users"); setSelectedBuyerId(ev.userId); setBuyerTab("chat"); }
    }
  }
  const spRows = sellerProductsList.data?.rows ?? [];
  const spSellerOptions = [...new Map(spRows.map((r) => [r.sellerId, r])).values()];
  const spFiltered = spRows.filter((r) => {
    if (spSellerFilter !== "all" && r.sellerId !== parseInt(spSellerFilter, 10)) return false;
    const q = spSearch.trim().toLowerCase();
    if (!q) return true;
    return r.productName.toLowerCase().includes(q) || r.sellerName.toLowerCase().includes(q) || (r.storeName ?? "").toLowerCase().includes(q);
  });
  const sections: Array<{ id: AdminSection; label: string; badge?: number; isNew?: boolean; alert?: number }> = [
    { id: "overview", label: t("adm.sec.overview"), alert: actCounts.total },
    { id: "sellers", label: t("adm.sec.sellers"), badge: apps.length, alert: pendingSellerCount },
    { id: "users", label: t("adm.sec.users"), badge: ov.users.length },
    { id: "products", label: t("adm.sec.products"), badge: products.data?.products.length ?? ov.totalProducts },
    { id: "sellerProducts", label: t("adm.sec.sellerProducts"), badge: spRows.length },
    { id: "profit", label: t("adm.sec.profit") },
    { id: "orders", label: t("adm.sec.orders"), badge: ov.orders.length, alert: actCounts.orders },
    { id: "wallet", label: t("adm.sec.wallet"), badge: (walletRequests.data?.requests ?? []).filter((r) => r.status === "pending").length, alert: actCounts.wallet },
    { id: "support", label: t("adm.sec.support"), badge: ov.pendingSupport + (chatThreads.data?.threads.filter((x) => x.awaitingReply).length ?? 0) + ((resetRequests.data?.requests ?? []).filter((r) => r.status === "pending").length), alert: actCounts.chats + actCounts.tickets + actCounts.resets },
    { id: "reviews", label: t("adm.sec.reviews") },
    { id: "plans", label: t("adm.sec.plans") },
    { id: "theme", label: t("adm.sec.theme") },
    { id: "settings", label: t("adm.sec.settings") },
  ];
  // Admin nav groups (DealX-style): the 13 sections folded into 8 clear
  // groups, so the sidebar shows one clean list instead of a scattered
  // pile. A group's badge/alert is the sum of its sections'. The tab
  // row under the top bar shows only the current group's pages.
  const ADMIN_GROUPS: Array<{ id: string; label: string; sections: AdminSection[] }> = [
    { id: "dashboard", label: t("adm.sec.overview"), sections: ["overview"] },
    { id: "orders", label: t("adm.sec.orders"), sections: ["orders"] },
    { id: "sellers", label: t("adm.sec.sellers"), sections: ["sellers"] },
    { id: "customers", label: t("adm.sec.users"), sections: ["users"] },
    { id: "products", label: t("adm.sec.products"), sections: ["products", "sellerProducts"] },
    { id: "finance", label: "Finance", sections: ["wallet", "profit", "plans"] },
    { id: "support", label: "Support", sections: ["support", "reviews"] },
    { id: "settings", label: t("adm.sec.settings"), sections: ["theme", "settings"] },
  ];
  const groupOf = (sec: AdminSection) => ADMIN_GROUPS.find((g) => g.sections.includes(sec)) ?? ADMIN_GROUPS[0];
  const activeGroup = groupOf(section);
  const groupBadge = (g: (typeof ADMIN_GROUPS)[number]) => sections.filter((sec) => g.sections.includes(sec.id)).reduce((n, sec) => n + (sec.badge ?? 0), 0);
  const groupAlert = (g: (typeof ADMIN_GROUPS)[number]) => sections.filter((sec) => g.sections.includes(sec.id)).reduce((n, sec) => n + (sec.alert ?? 0), 0);
  // Red "new" badges must DO something: clicking a tab/group/bell with a
  // red count jumps straight to the new items, not just the section top.
  const scrollToActivity = () => { window.setTimeout(() => document.getElementById("admin-activity")?.scrollIntoView({ behavior: "smooth", block: "start" }), 350); };
  const goAdminSection = (sec: AdminSection, alert = 0) => {
    if (alert > 0 && sec === "orders") { setOrdersShopKey(null); setOrdersShowAll(false); setOrdersCardFilter("new"); setSection("orders"); return; }
    if (alert > 0 && sec === "overview") { setSection("overview"); scrollToActivity(); return; }
    if (alert > 0 && sec === "wallet") { setWalletTab("requests"); setSection("wallet"); return; }
    if (alert > 0 && sec === "support") { setSupportTab(actCounts.resets > 0 ? "resets" : actCounts.tickets > 0 ? "tickets" : "live"); setSection("support"); return; }
    setSection(sec);
  };
  const goAdminGroup = (g: (typeof ADMIN_GROUPS)[number]) => {
    const alert = groupAlert(g);
    // Route to the section inside the group that actually has the new items.
    const withAlert = sections.find((sec) => g.sections.includes(sec.id) && (sec.alert ?? 0) > 0);
    goAdminSection(withAlert?.id ?? g.sections[0], alert);
  };
  function startEdit(pr: Product) { setEditing(pr); setPform({ name: pr.name, category: pr.category, description: pr.description, basePrice: String(pr.basePrice), oldPrice: pr.oldPrice ? String(pr.oldPrice) : "", profitPercent: String(pr.profitPercent), stock: String(pr.stock) }); setShowForm(true); }
  function startNew() { setEditing(null); setPform({ name: "", category: "Electronics", description: "", basePrice: "", oldPrice: "", profitPercent: String(settings?.defaultProfitPercent ?? 20), stock: "50" }); setShowForm(true); }
  const finForApp = (a: SellerApplication) => ({ availableBalance: a.walletBalance, totalBalance: a.totalBalance, pendingOrderHolds: a.pendingOrderHolds, usedAmount: a.usedAmount, pendingWithdrawal: a.pendingWithdrawal, pendingDeposit: a.pendingDeposit, pendingOrderEarnings: a.pendingOrderEarnings, totalPending: a.totalPending, totalOrderValue: a.totalOrderValue, orderCount: a.orderCount, totalDeposited: a.totalDeposited, totalWithdrawn: a.totalWithdrawn, totalAdminCredit: a.totalAdminCredit, earningsCleared: a.earnings });
  const bulkErrsNow = bulkTouched ? bulkErrors() : [];
  const bulkErrFor = (key: string) => bulkErrsNow.find((e) => e.key === key)?.msg;
  const bulkLast = (bulkHistory.data?.history ?? [])[0] ?? null;

  return (
    <div>
      {adminNotifPerm !== "granted" && adminNotifPerm !== "unsupported" && !adminNotifHidden && (
        <div role="dialog" aria-label={t("notif.adminTitle")} className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+84px)] z-50 mx-auto flex w-auto max-w-[min(28rem,calc(100vw-16px))] items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 shadow-xl min-[380px]:inset-x-3 min-[380px]:gap-3 min-[380px]:px-3.5 min-[380px]:py-3 sm:bottom-6 sm:px-4">
          <span aria-hidden className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] min-[380px]:flex">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold text-[var(--text)]">{t("notif.adminTitle")}</p>
            <p className="text-xs leading-relaxed text-[var(--dim)]">{adminNotifPerm === "denied" ? t("notif.deniedBody") : t("notif.adminBody")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5">
            {adminNotifPerm !== "denied" && <button type="button" onClick={() => void enableAdminNotifications()} className={primaryBtn + " whitespace-nowrap px-3.5 py-2 text-xs min-[380px]:px-4"}>{t("notif.enableBtn")}</button>}
            <button type="button" onClick={snoozeAdminNotif} className="whitespace-nowrap rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-bold text-[var(--dim)] min-[380px]:px-4">{t("notif.laterBtn")}</button>
          </div>
        </div>
      )}
      {/* Mobile sidebar backdrop */}
      {adminNavOpen && (
        <button
          type="button"
          aria-label={t("menu.close")}
          onClick={() => setAdminNavOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
        />
      )}
      <div className="flex items-start gap-5">
        {/* Premium admin sidebar: fixed charcoal panel (dark in both
            modes, like the reference), grouped nav, mobile drawer. */}
        <aside
          aria-label={t("adm.title")}
          className={`fixed inset-y-0 left-0 z-50 flex w-72 shrink-0 flex-col overflow-y-auto bg-[#20262C] p-4 text-[#F5F1E8] shadow-2xl transition-transform lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:translate-x-0 lg:rounded-2xl xl:w-80 ${adminNavOpen ? "translate-x-0" : "-translate-x-full"}`}
        >
          <div className="flex items-center gap-2.5 px-1 pb-4">
            {settings?.headerLogoUrl ? (
              <img src={settings.headerLogoUrl} alt="" className="h-10 w-10 shrink-0 rounded-xl object-contain" />
            ) : (
              <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A67C2E] font-display text-2xl font-extrabold text-white">S</span>
            )}
            <span className="min-w-0">
              <span className="block truncate font-display text-xl font-extrabold leading-none text-white">{settings?.storeName ?? "sheinmart"}</span>
              <span className="mt-1 block text-[11px] font-bold uppercase tracking-[0.25em] text-[#C9A86A]">Admin</span>
            </span>
            <button type="button" aria-label={t("menu.close")} onClick={() => setAdminNavOpen(false)} className="ml-auto rounded-lg px-2 py-1 text-lg text-[#A8A29A] lg:hidden">×</button>
          </div>
          <nav className="flex flex-col gap-0.5">
            {ADMIN_GROUPS.map((g) => {
              const isActive = g.sections.includes(section);
              const badge = groupBadge(g);
              const alert = groupAlert(g);
              return (
                <button key={g.id} type="button" aria-label={g.label} aria-current={isActive ? "page" : undefined} onClick={() => { goAdminGroup(g); setAdminNavOpen(false); }}
                  className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-bold ${isActive ? "bg-[#A67C2E] text-white" : "text-[#E8E6E1] hover:bg-white/10"}`}>
                  <span className="flex-1">{g.label}</span>
                  {alert > 0 && <span className="rounded-full bg-[#DC2626] px-2 py-0.5 text-[11px] font-bold text-white">{alert}</span>}
                  {badge > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${isActive ? "bg-white/20 text-white" : "bg-white/10 text-[#C9C4BC]"}`}>{badge}</span>}
                </button>
              );
            })}
          </nav>
          <div className="mt-auto pt-6">
            <p className="px-3 pb-3 text-center text-[11px] font-bold uppercase tracking-[0.25em] text-[#8B8F94]">{t("adm.sidebarTagline")}</p>
            {onBackToStore && (
              <button type="button" onClick={onBackToStore} className="w-full rounded-xl border border-[#A67C2E] px-4 py-2.5 text-sm font-bold text-[#C9A86A] hover:bg-[#A67C2E] hover:text-white">
                ← {t("adm.backToStore")}
              </button>
            )}
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          {/* Admin top bar: page title, notifications (activity feed),
              admin profile. Dark mode stays on the app header toggle. */}
          <div className="mb-4 flex items-center gap-2 sm:gap-3">
            <button type="button" aria-label={t("menu.open")} onClick={() => setAdminNavOpen(true)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-[var(--text)] lg:hidden">
              <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-5 w-5"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            </button>
            <h2 className="min-w-0 flex-1 truncate text-xl font-bold text-[var(--text)] sm:text-2xl">
              {sections.find((sec) => sec.id === section)?.label ?? t("adm.title")}
            </h2>
            <button type="button" aria-label={t("adm.notifications")} onClick={() => goAdminSection("overview", Math.max(actCounts.total, 1))} className="relative shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[var(--text)]">
              <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
              {actCounts.total > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#DC2626] px-1 text-[10px] font-bold text-white">{actCounts.total > 99 ? "99+" : actCounts.total}</span>}
            </button>
            <span className="flex shrink-0 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-1.5 pr-3">
              {user.hasPhotoFile ? (
                <SellerMediaImage sellerId={user.id} kind="photo" hasFile={user.hasPhotoFile} fallbackText={user.name} className="h-8 w-8 shrink-0 rounded-full" />
              ) : (
                <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent-strong)]">{(user.name ?? "A").trim().charAt(0).toUpperCase()}</span>
              )}
              <span className="hidden min-w-0 sm:block"><span className="block max-w-32 truncate text-sm font-bold leading-tight text-[var(--text)]">{user.name}</span><span className="block text-[11px] font-semibold leading-tight text-[var(--dim)]">Admin</span></span>
            </span>
          </div>
          {/* Top group menu: the 8 admin groups as a clean text menu under
              the top bar, so the admin can jump to any group from the top
              (like the old pill row, but professional — 8 groups, not 13
              scattered pills). The sidebar stays as the main nav; this is
              the quick top route. Badges/alerts show pending items. */}
          <nav className="mb-4 flex gap-1 overflow-x-auto whitespace-nowrap border-b border-[var(--border)] pb-2" role="navigation" aria-label="Admin groups">
            {ADMIN_GROUPS.map((g) => {
              const isActive = g.sections.includes(section);
              const badge = groupBadge(g);
              const alert = groupAlert(g);
              return (
                <button key={g.id} type="button" aria-label={g.label} aria-current={isActive ? "page" : undefined} onClick={() => goAdminGroup(g)}
                  className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-1.5 text-sm font-bold ${isActive ? "border-[var(--accent)] text-[var(--accent-strong)]" : "border-transparent text-[var(--dim)] hover:text-[var(--text)]"}`}>
                  {g.label}
                  {alert > 0 && <span className="rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold text-white">{alert}</span>}
                  {badge > 0 && <span className="rounded-full bg-[var(--surface-alt)] px-1.5 py-0.5 text-[10px] font-bold">{badge}</span>}
                </button>
              );
            })}
          </nav>
          {/* Group tabs (DealX-style): only the current group's pages,
              so the admin switches between related pages (Products /
              Seller Products, Wallet / Profit / Plans, …) without a
              13-pill row crowding every page. Single-page groups show
              no tab row at all. */}
          {activeGroup.sections.length > 1 && (
            <div className="sticky top-[var(--header-h,56px)] z-30 mb-4 overflow-x-auto bg-[var(--bg)] py-2" role="navigation" aria-label={activeGroup.label}>
              <div className="flex gap-2 whitespace-nowrap">
                {sections.filter((sec) => activeGroup.sections.includes(sec.id)).map((sec) => (
                  <button key={sec.id} type="button" aria-current={section === sec.id ? "page" : undefined} onClick={() => goAdminSection(sec.id, sec.alert ?? 0)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${section === sec.id ? "bg-[var(--accent)] text-[var(--accent-ink)] ring-2 ring-[var(--gold)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}>
                    {sec.label}
                    {sec.alert !== undefined && sec.alert > 0 && <span className="rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold text-white">{sec.alert}</span>}
                    {sec.badge !== undefined && sec.badge > 0 && <span className="rounded-full bg-[var(--surface-alt)] px-1.5 py-0.5 text-[10px] font-bold">{sec.badge}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {deleteMsg && <p role="status" className="mb-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">{deleteMsg}</p>}
          {section === "overview" && (<div>
            <h2 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">{t("adm.welcomeBack")}</h2>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {[
                { label: t("adm.totalOrders"), value: String(ordCounts.total), go: "orders" as AdminSection, color: "#2563EB", icon: (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /></svg>), delta: ordersDeltaPct !== null ? `${ordersDeltaPct >= 0 ? "+" : ""}${ordersDeltaPct}% ${t("adm.delta7")}` : ordersLast7 > 0 ? `${ordersLast7} ${t("adm.newIn7")}` : null, trend: ordersDeltaPct !== null ? (ordersDeltaPct >= 0 ? "up" : "down") : null },
                { label: t("adm.products"), value: String(ov.totalProducts), go: "products" as AdminSection, color: "#059669", icon: (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="M3.3 7 12 12l8.7-5" /><path d="M12 22V12" /></svg>), delta: productCategoryCount > 0 ? `${productCategoryCount} ${t("adm.categories")}` : null, trend: null },
                { label: t("adm.sellers"), value: String(sellersCount), go: "sellers" as AdminSection, color: "#7C3AED", icon: (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>), delta: `${sellersNew7} ${t("adm.newIn7")}`, trend: null },
                { label: t("act.title"), value: String(actCounts.total), go: "overview" as AdminSection, color: "#EA580C", action: () => { setSection("overview"); window.setTimeout(() => document.getElementById("admin-activity")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150); }, icon: (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>), delta: null, trend: null },
              ].map((c) => (
                <button key={c.label} type="button" aria-label={`${c.label}: ${c.value}`} onClick={() => { if ((c as { action?: () => void }).action) (c as { action: () => void }).action(); else setSection(c.go); }} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-sm transition-shadow hover:shadow-md">
                  <span className="flex items-start justify-between gap-2">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full text-white" style={{ backgroundColor: (c as { color?: string }).color ?? "#A67C2E" }}>{c.icon}</span>
                    {c.trend ? (<span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent-strong)]">{c.trend === "up" ? "↑" : "↓"}</span>) : (<span aria-hidden className="text-[var(--gold)]">→</span>)}
                  </span>
                  <span className="mt-3 block text-xs font-semibold text-[var(--dim)]">{c.label}</span>
                  <span className="mt-0.5 block font-display text-2xl font-extrabold text-[var(--text)]">{c.value}</span>
                  {c.delta && (<span className="mt-1 block text-xs text-[var(--dim)]">{c.delta}</span>)}
                </button>
              ))}
            </div>
            <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.totalVisits")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.todayVisits")}: <strong className="text-[var(--text)]">{ov.todayStoreVisits ?? 0}</strong> · {t("adm.manualVisits")}: <strong className="text-[var(--text)]">{ov.manualStoreVisits ?? 0}</strong></p>
              <p className="mt-3 font-display text-3xl font-extrabold text-[var(--text)]">{ov.totalStoreVisits ?? 0}</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input aria-label={t("adm.visitCountPh")} value={visitAdd} onChange={(e) => setVisitAdd(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder={t("adm.visitCountPh")} className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] sm:w-48" />
                <button type="button" onClick={async () => { const n = parseInt(visitAdd, 10); if (!n || n < 1) { setVisitAddMsg({ ok: false, text: t("adm.visitCountPh") }); return; } try { const r = await api.adminAddStoreVisits({ adminId: user!.id, count: Math.min(n, 10000) }); if (!r.ok) { setVisitAddMsg({ ok: false, text: r.error ?? "Failed." }); return; } setVisitAddMsg({ ok: true, text: `${r.added} ${t("adm.visitsAdded")}` }); setVisitAdd(""); invalidateAdmin(); } catch (e) { setVisitAddMsg({ ok: false, text: String((e as Error).message ?? e) }); } }} className="rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)]">{t("adm.addVisits")}</button>
              </div>
              {visitAddMsg && <p role="status" className={`mt-2 text-sm font-semibold ${visitAddMsg.ok ? "text-[var(--success-text-soft)]" : "text-rose-600"}`}>{visitAddMsg.text}</p>}
            </div>
            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <section aria-label={t("adm.recentOrders")} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.recentOrders")}</h3>
                  <button type="button" onClick={() => setSection("orders")} className="shrink-0 text-sm font-bold text-[var(--gold)]">{t("adm.viewAll")} →</button>
                </div>
                {ordersNewFirst.length === 0 ? (
                  <p className="mt-3 text-sm text-[var(--dim)]">{t("adm.noOrders")}</p>
                ) : (
                  <div className="mt-3 flex flex-col gap-2">
                    {ordersNewFirst.slice(0, 5).map((o) => {
                      const buyer = (ov.users ?? []).find((u) => u.id === o.buyerId);
                      const shopInfo = sellerInfoByOrder.get(o.id);
                      const shopUser = (ov.users ?? []).find((u) => u.id === (shopInfo?.primarySellerId ?? o.sellerId));
                      const shopName = shopInfo?.primaryStoreName?.trim() || shopUser?.storeName?.trim() || shopInfo?.primarySellerName || shopUser?.name || o.customerName?.trim() || buyer?.name || "—";
                      const isNewRecent = newOrderIdSet.has(o.id);
                      return (
                        <div key={o.id} className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${isNewRecent ? "border-[var(--gold)] bg-[var(--amber-bg)] ring-1 ring-[var(--gold)]/50" : "border-[var(--border)]"}`}>
                          <strong className="text-[var(--text)]">#{o.id}</strong>
                          {isNewRecent && <NewBadge />}
                          <span className="min-w-0 flex-1 truncate text-[var(--dim)]">{shopName}</span>
                          <span className="text-xs text-[var(--dim)]">{new Date(o.createdAt).toLocaleDateString()}</span>
                          <StatusBadge status={o.status} />
                          <button type="button" aria-label={`View order ${o.id}`} onClick={() => { if (isNewRecent) markSeen.mutate({ kind: "order", refId: o.id }); setOrdersShopKey(orderShopKey(o)); setOrdersShowAll(false); setSection("orders"); }} className="text-xs font-bold text-[var(--gold)]">→</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
              <section aria-label={t("adm.needsAttention")} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.needsAttention")}</h3>
                  <button type="button" onClick={() => setSection("support")} className="shrink-0 text-sm font-bold text-[var(--gold)]">{t("adm.viewAll")} →</button>
                </div>
                <div className="mt-3 flex flex-col gap-4">
                  {/* New seller applications + pending orders first: the
                      two jobs the owner does most (approve a new seller,
                      complete an order) — one tap from the Dashboard. */}
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[var(--text)]">{t("adm.sec.sellers")}</p>
                      <p className="text-xs leading-snug text-[var(--dim)]">{t("adm.viewSellersSub")}</p>
                    </div>
                    <span className="shrink-0 font-display text-xl font-extrabold text-[var(--text)]">{pendingSellerCount}</span>
                    <button type="button" aria-label={t("adm.sec.sellers")} onClick={() => setSection("sellers")} className="shrink-0 text-[var(--gold)]">→</button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[var(--text)]">{t("adm.pendingOrders")}</p>
                      <p className="text-xs leading-snug text-[var(--dim)]">{t("adm.manageOrdersSub")}</p>
                    </div>
                    <span className="shrink-0 font-display text-xl font-extrabold text-[var(--text)]">{ordCounts.pending}</span>
                    <button type="button" aria-label={t("adm.pendingOrders")} onClick={() => setSection("orders")} className="shrink-0 text-[var(--gold)]">→</button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[var(--text)]">{t("adm.resetRequests")}</p>
                      <p className="text-xs leading-snug text-[var(--dim)]">{t("adm.resetRequestsSub")}</p>
                    </div>
                    <span className="shrink-0 font-display text-xl font-extrabold text-[var(--text)]">{(resetRequests.data?.requests ?? []).filter((r) => r.status === "pending").length}</span>
                    <button type="button" aria-label={t("adm.resetRequests")} onClick={() => setSection("support")} className="shrink-0 text-[var(--gold)]">→</button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6.5 9.5h.01M17.5 14.5h.01" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[var(--text)]">{t("adm.walletRequests")}</p>
                      <p className="text-xs leading-snug text-[var(--dim)]">{t("adm.walletRequestsSub")}</p>
                    </div>
                    <span className="shrink-0 font-display text-xl font-extrabold text-[var(--text)]">{(walletRequests.data?.requests ?? []).filter((r) => r.status === "pending").length}</span>
                    <button type="button" aria-label={t("adm.walletRequests")} onClick={() => setSection("wallet")} className="shrink-0 text-[var(--gold)]">→</button>
                  </div>
                </div>
              </section>
            </div>
            <div id="admin-activity" className="mt-6 scroll-mt-[calc(var(--header-h,3.5rem)+1rem)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-sm sm:p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-extrabold text-[var(--text)]">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{aChat}</span>
                {t("act.title")}
                {actCounts.total > 0 && <button type="button" aria-label={`${actCounts.total} ${t("act.newCount")}`} onClick={scrollToActivity} className="rounded-full bg-[var(--alert)] px-2.5 py-1 text-xs font-bold text-[var(--alert-ink)]">{actCounts.total} {t("act.newCount")} →</button>}
                {actCounts.total > 0 && <button type="button" disabled={markSeen.isPending} onClick={() => { for (const ev of activity.data?.events ?? []) if (ev.isNew) markSeen.mutate({ kind: ev.kind, refId: ev.refId }); }} className="ml-auto rounded-full border border-[var(--border)] px-3 py-1 text-xs font-bold text-[var(--text)] disabled:opacity-50">✓ Mark all read</button>}
              </h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("act.sub")}</p>
              {activity.isPending ? (
                <p className="mt-2 text-sm text-[var(--dim)]">{t("common.loading")}</p>
              ) : (activity.data?.events ?? []).length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">{t("act.none")}</p>
              ) : (
                <div className="mt-3 flex max-h-[26rem] flex-col gap-2 overflow-y-auto pr-1">
                  {(activity.data?.events ?? []).map((ev) => {
                    const icon = ev.kind === "order" ? "🛒" : ev.kind === "chat" ? "💬" : ev.kind === "wallet" ? "👛" : ev.kind === "ticket" ? "🎫" : "🔑";
                    const what = ev.kind === "order" ? t("act.placedOrder") : ev.kind === "chat" ? t("act.sentChat") : ev.kind === "wallet" ? t("act.walletReq") : ev.kind === "ticket" ? t("act.openedTicket") : t("act.askedReset");
                    const hkey = `${ev.kind}:${ev.refId}`;
                    return (
                      <div key={hkey} className={`rounded-xl border px-3 py-2.5 ${ev.isNew ? "border-2 border-[var(--alert)] bg-[var(--alert-bg)] ring-2 ring-[var(--alert)]/40 shadow-md" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span aria-hidden>{icon}</span>
                          <strong className="text-[var(--text)]">{ev.customerName}</strong>
                          {ev.storeName && <span className="text-xs font-semibold text-[var(--dim)]">· {ev.storeName}</span>}
                          <span className="text-[var(--dim)]">{what}</span>
                          {ev.isNew && <NewBadge />}
                          <span className="ml-auto text-xs text-[var(--dim)]">{new Date(ev.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[var(--dim)]">{ev.loginId} · {ev.detail}{ev.amount !== null ? ` · ${fmtExact(ev.amount)}` : ""} · {ev.status}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <button type="button" aria-label={`Open activity for ${ev.customerName}`} onClick={() => openActivity(ev)} className={primaryBtn + " px-3 py-1 text-xs"}>{t("act.open")}</button>
                          {hideConfirmKey === hkey ? (
                            <>
                              <span className="text-xs font-semibold text-[var(--text)]">{t("act.hideQ")}</span>
                              <button type="button" aria-label="Confirm hide this activity entry" disabled={dismissActivity.isPending} onClick={() => dismissActivity.mutate({ kind: ev.kind, refId: ev.refId })} className="rounded-md bg-rose-600 px-2 py-1 text-xs font-bold text-white disabled:opacity-50">{t("act.confirmHide")}</button>
                              <button type="button" aria-label="Cancel hide activity entry" onClick={() => setHideConfirmKey(null)} className="text-xs font-semibold text-[var(--dim)]">{t("adm.cancel")}</button>
                            </>
                          ) : (
                            <button type="button" aria-label={`Hide activity entry for ${ev.customerName}`} onClick={() => setHideConfirmKey(hkey)} className="rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--dim)]">{t("act.hide")}</button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="mt-3 text-xs leading-snug text-[var(--dim)]">{t("act.noDeleteNote")}</p>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              {[
                { label: t("adm.completedOrders"), value: String(ordCounts.completed), go: "orders" as AdminSection },
                { label: t("adm.pendingOrders"), value: String(ordCounts.pending), go: "orders" as AdminSection },
                { label: t("adm.shippedOrders"), value: String(ordCounts.shipped), go: "orders" as AdminSection },
                { label: t("adm.revenue"), value: fmtExact(ov.totalRevenue), go: "orders" as AdminSection },
                { label: t("adm.profitPool"), value: fmtExact(ov.totalProfitPool), go: "orders" as AdminSection },
                { label: t("fin.available") + " (all sellers)", value: fmtExact(ov.totalWalletBalance), go: "wallet" as AdminSection },
                { label: t("fin.pending") + " (all sellers)", value: fmtExact(ov.totalPendingAmount), go: "wallet" as AdminSection },
                { label: t("fin.used") + " (all sellers)", value: fmtExact(ov.totalUsedAmount), go: "wallet" as AdminSection },
                { label: t("adm.tickets") + " (open)", value: String(ov.pendingSupport), go: "support" as AdminSection },
              ].map((s) => (<button key={s.label} type="button" aria-label={`${s.label}: ${s.value}`} onClick={() => setSection(s.go)} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center"><p className="font-display text-lg font-extrabold text-[var(--text)]">{s.value}</p><p className="mt-0.5 text-xs text-[var(--dim)]">{s.label} →</p></button>))}
            </div>
            <h4 className="mt-6 font-display font-bold text-[var(--text)]">{t("adm.recentActivity")}</h4>
            {(ov.recentNotifications ?? []).length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("act.none")}</p> : <div className="mt-2 flex flex-col gap-2">{(ov.recentNotifications ?? []).map((n) => (<div key={n.id} className="flex flex-wrap gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"><strong>{n.sellerName}</strong><span className="text-[var(--dim)]">Order #{n.orderId} · {n.productName} · {fmtExact(n.amount)}</span><span className="ml-auto text-xs text-[var(--dim)]">{new Date(n.createdAt).toLocaleString()}</span></div>))}</div>}
          </div>)}

          {section === "sellers" && (<div>
            {!selectedSeller ? (<>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.sec.sellers")} <span className="text-[var(--dim)]">({apps.length})</span></h3>
                {pendingSellerCount > 0 && <span className="rounded-full bg-[var(--amber-bg)] px-2.5 py-1 text-xs font-bold text-[var(--gold)]">⏳ {pendingSellerCount} {t("adm.pendingCount")}</span>}
                <span className="relative ml-auto w-full sm:w-72">
                  <input type="search" enterKeyHint="search" autoComplete="off" value={sellerSearch} onChange={(e) => setSellerSearch(e.target.value)} placeholder={t("aord.searchShopsPh")} className={inputCls + " w-full rounded-full! px-4!"} aria-label="Search sellers by shop name, seller name, email or phone" />
                  {sellerSearch.trim() !== "" && sellerApps.length > 0 && (
                    <span className="absolute inset-x-0 top-full z-30 mt-1.5 block overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl">
                      {sellerApps.slice(0, 6).map((a) => (
                        <button key={a.id} type="button" aria-label={`Open seller ${a.name}`} onClick={() => { setSelectedSellerId(a.id); setSellerTab(a.verificationStatus === "Approved" ? "orders" : "personal"); setSellerSearch(""); }} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--surface-alt)]">
                          <AdminSellerLogo adminId={user.id} sellerId={a.id} hasFile={a.hasLogoFile} fallbackText={a.storeName ?? a.name} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold text-[var(--text)]">{a.storeName ?? a.name}</span>
                            <span className="block truncate text-xs text-[var(--dim)]">{a.name}{a.email ? ` · ${a.email}` : ""}</span>
                          </span>
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              </div>
              {sellerSearch.trim() !== "" && sellerApps.length === 0 && apps.length > 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("aord.noShopMatch")}</p>}
              {apps.length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noApplications")}</p> : <div className="mt-3 grid gap-3 xl:grid-cols-2 xl:items-start">{sellerApps.map((a) => (<div key={a.id} className={`rounded-xl border bg-[var(--surface)] p-4 ${a.verificationStatus === "pending" ? "border-2 border-[var(--gold)] shadow-[0_0_0_3px_var(--amber-bg)]" : "border-[var(--border)]"}`}>
                <div className="flex flex-wrap items-center gap-2"><AdminSellerLogo adminId={user.id} sellerId={a.id} hasFile={a.hasLogoFile} fallbackText={a.storeName ?? a.name} /><div className="min-w-0"><strong className="text-[var(--text)]">{a.storeName ?? a.name}</strong><p className="text-xs text-[var(--dim)]">{a.name} · {a.email ?? ""}{a.phone ? ` · ${fmtPhone(a.phone, a.country)}` : ""} · {a.city ?? ""}{a.state ? `, ${a.state}` : ""}</p></div>{a.verificationStatus === "approved" ? <VerifiedBadge /> : <StatusBadge status={a.verificationStatus} />}<PlanBadge planId={(a as any).planId} bonusPct={(a as any).planBonusPct} /><FreezeBadge frozen={(a as any).accountFrozen} deadlineAt={(a as any).freezeDeadlineAt} />{awaitingChat.has(a.id) && <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--alert-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--alert)]">{t("chat.waiting")}<NewBadge /></span>}<span className="ml-auto text-xs text-[var(--dim)]">{t("adm.joined")}: {new Date(a.createdAt).toLocaleDateString()}</span></div>
                <div className="mt-3 grid grid-cols-2 gap-2 min-[520px]:grid-cols-5">
                  {[
                    { label: t("w.balance"), value: fmtExact(a.walletBalance), strong: true },
                    { label: t("w.recPending"), value: fmtExact(a.totalPending) },
                    { label: t("adm.productsInStore"), value: String(a.productCount) },
                    { label: t("adm.orders"), value: String(a.orderCount) },
                    { label: t("adm.totalSales"), value: fmtExact(a.totalSales) },
                  ].map((s) => (
                    <div key={s.label} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2">
                      <p className="truncate text-[11px] font-semibold text-[var(--dim)]">{s.label}</p>
                      <p className={`font-display text-sm font-extrabold ${s.strong ? "text-[var(--accent)]" : "text-[var(--text)]"}`}>{s.value}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" aria-label={`View seller ${a.name}`} onClick={() => { setSelectedSellerId(a.id); setSellerTab(a.verificationStatus === "Approved" ? "orders" : "personal"); setCreditOk(null); setCreditErr(null); setQuickQty({}); setQuickErr(null); setQuickOk(null); setNoticeResult(null); setNoticeOpenOrderId(null); setNoticeGeneral(""); setVerifyMsg(null); setRejectReason(""); }} className={primaryBtn + " px-3 py-2 text-xs"}>{t("adm.viewSeller")}</button>
                  {a.verificationStatus === "pending" && <><button type="button" aria-label={`Approve seller ${a.name}`} disabled={review.isPending} onClick={() => setReviewConfirm({ sellerId: a.id, decision: "approved", name: a.name, storeName: a.storeName, detail: false })} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">✓ {t("adm.approve")}</button><button type="button" aria-label={`Reject seller ${a.name}`} disabled={review.isPending} onClick={() => setReviewConfirm({ sellerId: a.id, decision: "rejected", name: a.name, storeName: a.storeName, detail: false })} className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">✕ {t("adm.reject")}</button></>}
                  {a.verificationStatus === "approved" && ((a as any).accountFrozen
                    ? <button type="button" aria-label={`Unfreeze seller ${a.name}`} onClick={() => setFreezeConfirm({ sellerId: a.id, name: a.name, storeName: a.storeName, mode: "unfreeze", hours: "24", reason: "" })} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">{t("freeze.unfreezeBtn")}</button>
                    : <><button type="button" aria-label={`Freeze seller ${a.name}`} onClick={() => setFreezeConfirm({ sellerId: a.id, name: a.name, storeName: a.storeName, mode: "freeze", hours: "24", reason: "" })} className="rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white">{t("freeze.btn")}</button>{(a as any).freezeDeadlineAt
                      ? <button type="button" aria-label={`Cancel freeze timer for ${a.name}`} onClick={() => setFreezeConfirm({ sellerId: a.id, name: a.name, storeName: a.storeName, mode: "cancelTimer", hours: "24", reason: "" })} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-600">{t("freeze.cancelTimerBtn")}</button>
                      : <button type="button" aria-label={`Start freeze timer for ${a.name}`} onClick={() => setFreezeConfirm({ sellerId: a.id, name: a.name, storeName: a.storeName, mode: "timer", hours: "24", reason: "" })} className="rounded-lg border border-rose-400 px-3 py-2 text-xs font-bold text-rose-600">{t("freeze.timerBtn")}</button>}</>)}
                  <button type="button" aria-label={`Delete seller account ${a.name}`} onClick={() => setDeleteTarget({ id: a.id, role: "seller", title: a.name, detail: `${a.storeName ?? ""} · ${a.email ?? ""} · ${a.phone ? `${fmtPhone(a.phone, a.country)}` : ""}` })} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-600">{t("del.sellerBtn")}</button>
                </div>
              </div>))}</div>}
            </>) : (<>
              <button type="button" onClick={() => setSelectedSellerId(null)} className={ghostBtn + " px-3 py-2 text-xs"}>{t("adm.backToSellers")}</button>
              {/* Summary header — tidy labelled rows: every field on its own
                  line in a clean grid that wraps without overlapping, on
                  phone and desktop alike. Details live in the tabs below. */}
              <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-start gap-3">
                  <AdminSellerLogo adminId={user.id} sellerId={selectedSeller.id} hasFile={selectedSeller.hasLogoFile} fallbackText={selectedSeller.storeName ?? selectedSeller.name} />
                  <div className="min-w-0 flex-1">
                    <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold leading-snug text-[var(--text)]">{selectedSeller.storeName ?? selectedSeller.name}{selectedSeller.verificationStatus === "approved" && <VerifiedBadge />}<PlanBadge planId={(selectedSeller as any).planId} bonusPct={(selectedSeller as any).planBonusPct} /><FreezeBadge frozen={(selectedSeller as any).accountFrozen} deadlineAt={(selectedSeller as any).freezeDeadlineAt} /></h3>
                    <p className="mt-0.5 break-words text-sm font-medium text-[var(--text)]">{selectedSeller.name}</p>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-[var(--border)] pt-3 min-[520px]:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.loginId")}</dt>
                    <dd className="mt-0.5 break-all text-sm font-semibold text-[var(--text)]">{selectedSeller.email ?? (selectedSeller.phone ? `${fmtPhone(selectedSeller.phone, selectedSeller.country)}` : "—")}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("sa.phone")}</dt>
                    <dd className="mt-0.5 break-words text-sm font-semibold text-[var(--text)]">{selectedSeller.phone ? `${fmtPhone(selectedSeller.phone, selectedSeller.country)}` : "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.joined")}</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-[var(--text)]">{new Date(selectedSeller.createdAt).toLocaleDateString()}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("sd.verification")}</dt>
                    <dd className="mt-1"><StatusBadge status={selectedSeller.verificationStatus} /></dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.walletBalance")}</dt>
                    <dd className="mt-0.5 font-display text-base font-extrabold text-[var(--text)]">{fmtExact(selectedSeller.walletBalance)}</dd>
                  </div>
                </dl>
                {selectedSeller.verificationStatus === "approved" && (
                  <div className="mt-3 border-t border-[var(--border)] pt-3">
                    <h4 className="mb-2 font-display text-sm font-extrabold text-[var(--text)]">{t("freeze.heading")}</h4>
                    <div className="flex flex-wrap items-center gap-2">
                    {(selectedSeller as any).accountFrozen ? (
                      <><span className="text-sm font-semibold text-sky-800">{t("freeze.badge")}{(selectedSeller as any).freezeReason ? ` · ${(selectedSeller as any).freezeReason}` : ""}</span><button type="button" onClick={() => setFreezeConfirm({ sellerId: selectedSeller.id, name: selectedSeller.name, storeName: selectedSeller.storeName, mode: "unfreeze", hours: "24", reason: "" })} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">{t("freeze.unfreezeBtn")}</button></>
                    ) : (
                      <><button type="button" onClick={() => setFreezeConfirm({ sellerId: selectedSeller.id, name: selectedSeller.name, storeName: selectedSeller.storeName, mode: "freeze", hours: "24", reason: "" })} className="rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white">{t("freeze.btn")}</button>{(selectedSeller as any).freezeDeadlineAt
                        ? <button type="button" onClick={() => setFreezeConfirm({ sellerId: selectedSeller.id, name: selectedSeller.name, storeName: selectedSeller.storeName, mode: "cancelTimer", hours: "24", reason: "" })} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-600">{t("freeze.cancelTimerBtn")}</button>
                        : <button type="button" onClick={() => setFreezeConfirm({ sellerId: selectedSeller.id, name: selectedSeller.name, storeName: selectedSeller.storeName, mode: "timer", hours: "24", reason: "" })} className="rounded-lg border border-rose-400 px-3 py-2 text-xs font-bold text-rose-600">{t("freeze.timerBtn")}</button>}</>
                    )}
                    </div>
                  </div>
                )}
              </div>
              {/* Section tabs — only ONE section's content shows at a time */}
              <div className="scrollbar-none mt-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label={selectedSeller.storeName ?? selectedSeller.name}>
                {([
                  { id: "orders", label: `${t("tab.orders")} (${(sellerOrdersAdmin.data?.orders ?? []).length})` },
                  { id: "wallet", label: t("tab.wallet") },
                  { id: "products", label: `${t("tab.products")} (${selectedSellerPicks.length})` },
                  { id: "personal", label: t("tab.personal") },
                  { id: "chat", label: t("tab.chat") },
                ] as Array<{ id: SellerDetailTab; label: string }>).map((tb) => (
                  <button key={tb.id} type="button" role="tab" aria-selected={sellerTab === tb.id} aria-label={tb.label} onClick={() => setSellerTab(tb.id)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold ${sellerTab === tb.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}>
                    {tb.label}
                    {tb.id === "orders" && (sellerOrdersAdmin.data?.orders ?? []).some((o) => o.status === "Pending") && <span className="rounded-full bg-[var(--alert)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--alert-ink)]">{(sellerOrdersAdmin.data?.orders ?? []).filter((o) => o.status === "Pending").length}</span>}
                    {tb.id === "chat" && awaitingChat.has(selectedSeller.id) && <span className="rounded-full bg-[var(--alert)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--alert-ink)]">●</span>}
                  </button>
                ))}
              </div>
              {sellerTab === "personal" && (<div role="tabpanel">
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"><h4 className="font-display font-bold">{t("sa.step1")}</h4><dl className="mt-2 flex flex-col gap-1 text-sm">{[[t("acc.country"), selectedSeller.country ?? t("acc.notSet")], [t("sa.phone"), selectedSeller.phone], [t("sa.dob"), selectedSeller.dateOfBirth], [t("sa.address"), selectedSeller.address], [t("sa.city"), selectedSeller.city], [t("sa.state"), selectedSeller.state], [t("sa.pin"), selectedSeller.pinCode]].filter(([, v]) => v).map(([k, v]) => (<div key={k} className="flex gap-2"><dt className="shrink-0 text-[var(--dim)]">{k}:</dt><dd className="break-words">{v}</dd></div>))}</dl></div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"><h4 className="font-display font-bold">{t("sa.step2")}</h4><dl className="mt-2 flex flex-col gap-1 text-sm">{[[t("sa.storeDesc"), selectedSeller.storeDescription], [t("sa.storeAddress"), selectedSeller.storeAddress], [t("sa.businessType"), selectedSeller.businessType], [t("sa.gst"), selectedSeller.gstNumber], [t("sa.docType"), selectedSeller.docType], [t("sa.docNumber"), selectedSeller.docNumber]].filter(([, v]) => v).map(([k, v]) => (<div key={k} className="flex gap-2"><dt className="shrink-0 text-[var(--dim)]">{k}:</dt><dd className="break-words">{v}</dd></div>))}</dl></div>
              </div>
              <h4 className="mt-5 font-display font-bold text-[var(--text)]">{t("adm.documents")}</h4>
              <p className="mt-1 text-xs text-[var(--dim)]">{t("adm.docSecureNote")}</p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <SellerDocCard adminId={user.id} sellerId={selectedSeller.id} kind="photo" label={t("sd.photoFile")} fileName={selectedSeller.photoFileName} hasFile={selectedSeller.hasPhotoFile} contentType={selectedSeller.photoContentType} size={selectedSeller.photoSize} onView={setViewer} />
                <SellerDocCard adminId={user.id} sellerId={selectedSeller.id} kind="logo" label={t("sd.logoFile")} fileName={selectedSeller.storeLogoFileName} hasFile={selectedSeller.hasLogoFile} contentType={selectedSeller.logoContentType} size={selectedSeller.logoSize} onView={setViewer} />
                <SellerDocCard adminId={user.id} sellerId={selectedSeller.id} kind="docFront" label={t("sa.docFront")} fileName={selectedSeller.docFrontFileName} hasFile={selectedSeller.hasDocFrontFile} contentType={selectedSeller.docFrontContentType} size={selectedSeller.docFrontSize} onView={setViewer} />
                <SellerDocCard adminId={user.id} sellerId={selectedSeller.id} kind="docBack" label={t("sa.docBack")} fileName={selectedSeller.docBackFileName} hasFile={selectedSeller.hasDocBackFile} contentType={selectedSeller.docBackContentType} size={selectedSeller.docBackSize} onView={setViewer} />
              </div>
              <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <h4 className="font-display font-bold text-[var(--text)]">{t("adm.storeRatings")}</h4>
                <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.ratingsNote")}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-sm font-bold text-[var(--text)]">{t("sd.serviceRating")}
                    <select key={`s-${selectedSeller.id}`} ref={ratingServiceRef} defaultValue={selectedSeller.serviceRating != null ? String(selectedSeller.serviceRating) : ""} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-normal text-[var(--text)]">
                      <option value="">{t("sd.notRated")}</option>
                      {[1, 2, 3, 4, 5].map((n) => (<option key={n} value={String(n)}>★ {n}</option>))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-bold text-[var(--text)]">{t("sd.logisticsRating")}
                    <select key={`l-${selectedSeller.id}`} ref={ratingLogisticsRef} defaultValue={selectedSeller.logisticsRating != null ? String(selectedSeller.logisticsRating) : ""} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-normal text-[var(--text)]">
                      <option value="">{t("sd.notRated")}</option>
                      {[1, 2, 3, 4, 5].map((n) => (<option key={n} value={String(n)}>★ {n}</option>))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-bold text-[var(--text)]">{t("sd.overallRating")}
                    <select key={`o-${selectedSeller.id}`} ref={ratingOverallRef} defaultValue={selectedSeller.overallRating != null ? String(selectedSeller.overallRating) : ""} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-normal text-[var(--text)]">
                      <option value="">{t("sd.notRated")}</option>
                      {[1, 2, 3, 4, 5].map((n) => (<option key={n} value={String(n)}>★ {n}</option>))}
                    </select>
                  </label>
                </div>
                <button type="button" onClick={async () => { const num = (v: string | undefined) => (v && v !== "" ? parseInt(v, 10) : null); try { const r = await api.adminSetSellerRatings({ adminId: user!.id, sellerId: selectedSeller.id, serviceRating: num(ratingServiceRef.current?.value), logisticsRating: num(ratingLogisticsRef.current?.value), overallRating: num(ratingOverallRef.current?.value) }); if (!r.ok) { setRatingMsg({ ok: false, text: r.error ?? "Failed.", sellerId: selectedSeller.id }); return; } setRatingMsg({ ok: true, text: t("adm.ratingsSaved"), sellerId: selectedSeller.id }); invalidateAdmin(); } catch (e) { setRatingMsg({ ok: false, text: String((e as Error).message ?? e), sellerId: selectedSeller.id }); } }} className="mt-3 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)]">{t("adm.saveRatings")}</button>
                {ratingMsg && ratingMsg.sellerId === selectedSeller.id && <p role="status" className={`mt-2 text-sm font-semibold ${ratingMsg.ok ? "text-[var(--success-text-soft)]" : "text-rose-600"}`}>{ratingMsg.text}</p>}
              </div>
              <div className={`mt-5 rounded-xl border-2 p-4 ${selectedSeller.verificationStatus === "pending" ? "border-[var(--gold)] bg-[var(--amber-bg)]" : selectedSeller.verificationStatus === "approved" ? "border-emerald-500 bg-[var(--success-bg)]" : "border-rose-400 bg-[var(--danger-bg)]"}`}>
                <h4 className="font-display font-bold text-[var(--text)]">{t("adm.verifyTitle")}</h4>
                {selectedSeller.verificationStatus === "approved" ? (
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--text)]">{t("adm.nowVerified")} <VerifiedBadge /></p>
                ) : selectedSeller.verificationStatus === "rejected" ? (
                  <>
                    <p className="mt-1 text-sm text-[var(--text)]">{t("adm.rejectedState")}</p>
                    <button type="button" aria-label={`Approve seller ${selectedSeller.name} now`} disabled={reviewDetail.isPending} onClick={() => setReviewConfirm({ sellerId: selectedSeller.id, decision: "approved", name: selectedSeller.name, storeName: selectedSeller.storeName, detail: true })} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t("adm.verifyBtn")}</button>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm text-[var(--text)]">{t("adm.verifySub")}</p>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <button type="button" aria-label={`Verify and approve seller ${selectedSeller.name}`} disabled={reviewDetail.isPending} onClick={() => setReviewConfirm({ sellerId: selectedSeller.id, decision: "approved", name: selectedSeller.name, storeName: selectedSeller.storeName, detail: true })} className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t("adm.verifyBtn")}</button>
                      <button type="button" aria-label={`Reject seller ${selectedSeller.name}`} disabled={reviewDetail.isPending} onClick={() => setReviewConfirm({ sellerId: selectedSeller.id, decision: "rejected", name: selectedSeller.name, storeName: selectedSeller.storeName, reason: rejectReason.trim() || undefined, detail: true })} className="rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t("adm.rejectBtn")}</button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">{["Documents are not clear. Please upload clear photos and apply again.", "Details do not match the documents. Please check and apply again.", "Required information is incomplete. Please complete all fields and apply again."].map((q) => <button key={q} type="button" onClick={() => setRejectReason(q)} className="rounded-full border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700">{q}</button>)}</div>
                    <textarea aria-label={t("adm.rejectReasonPh")} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={2} placeholder={t("adm.rejectReasonPh")} className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
                  </>
                )}
                {verifyMsg && verifyMsg.sellerId === selectedSeller.id && <p role="status" className={`mt-2 text-sm font-semibold ${verifyMsg.ok ? "text-[var(--success-text-soft)]" : "text-rose-600"}`}>{verifyMsg.text}</p>}
              </div>
                            {renderSetUserPassword({ id: selectedSeller.id, name: selectedSeller.name })}
              <div className="mt-5 rounded-xl border border-rose-300 bg-[var(--danger-bg)] p-4">
                <button type="button" aria-label={`Delete seller account ${selectedSeller.name}`} onClick={() => setDeleteTarget({ id: selectedSeller.id, role: "seller", title: selectedSeller.name, detail: `${selectedSeller.storeName ?? ""} · ${selectedSeller.email ?? ""} · ${selectedSeller.phone ? `${fmtPhone(selectedSeller.phone, selectedSeller.country)}` : ""}` })} className="rounded-lg bg-rose-600 px-4 py-2 font-display text-sm font-bold text-white">{t("del.sellerBtn")}</button>
              </div>
              </div>)}
              {sellerTab === "orders" && (<div role="tabpanel">
              {renderSellerOrdersAdmin(selectedSeller)}
              {renderSellerQuickSend(selectedSeller)}
              </div>)}
              {sellerTab === "products" && (<div role="tabpanel">
                <h4 className="mt-4 font-display font-bold text-[var(--text)]">{t("tab.products")} — {selectedSeller.storeName ?? selectedSeller.name} ({selectedSellerPicks.length})</h4>
                {selectedSellerPicks.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">{t("qs.noProducts")}</p>
                ) : (
                  <div className="mt-2 flex flex-col gap-2">
                    {selectedSellerPicks.map((r) => (
                      <div key={r.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <strong className="text-sm text-[var(--text)]">{r.productName}</strong>
                          <span className="text-xs text-[var(--dim)]">{r.category}</span>
                          <span className="ml-auto font-display text-sm font-bold text-[var(--text)]">{fmt(r.sellingPrice)}</span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--dim)]">{t("sp.base")}: {fmt(r.basePrice)} · {t("sp.profitPct")}: <strong className="text-[var(--accent)]">{r.profitPercent}%</strong> (+{fmt(r.profitAmount)}) · {t("qs.stock")}: {r.stock} · {t("sp.addedOn")}: {new Date(r.createdAt).toLocaleDateString()}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>)}
              {sellerTab === "wallet" && (<div role="tabpanel">
              <h4 className="mt-5 font-display font-bold text-[var(--text)]">{t("adm.walletBalance")}: {fmtExact(selectedSeller.walletBalance)}</h4>
              <div className="mt-2"><FinanceSummary finance={finForApp(selectedSeller)} /></div>
              {renderWalletStatement()}
              {sellerFinance.data ? <FinanceOrdersLedger finance={sellerFinance.data} /> : <p className="mt-2 text-sm text-[var(--dim)]">{t("common.loading")}</p>}
              <form className="mt-5 rounded-xl border-2 border-[var(--accent)]/25 bg-[var(--surface)] p-4" onSubmit={(e) => { e.preventDefault(); setCreditOk(null); const amt = parseFloat(creditAmount) || 0; if (!(amt > 0)) { setCreditErr("Amount must be more than zero — please enter a valid amount."); return; } setCreditErr(null); credit.mutate(); }}>
                <h4 className="font-display font-bold text-[var(--text)]">{t("adm.addAmount")}</h4>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label={`${t("w.amount")} (${currency === "INR" ? "₹" : currency === "USD" ? "$" : "₮"})`}><input type="number" inputMode="decimal" min={0} step="any" value={creditAmount} onChange={(e) => setCreditAmount(e.target.value)} className={inputCls} aria-label="Amount to add to seller wallet" /></Field>
                  <Field label={t("adm.addAmountNote")}><input value={creditNote} onChange={(e) => setCreditNote(e.target.value)} className={inputCls} aria-label="Reason for adding amount" /></Field>
                </div>
                {creditErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {creditErr}</p>}
                {creditOk && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {creditOk}</p>}
                <button type="submit" disabled={credit.isPending} className={primaryBtn + " mt-3"}>{t("adm.addAmountBtn")}</button>
              </form>
              <form className="mt-4 rounded-xl border-2 border-rose-400/40 bg-[var(--surface)] p-4" onSubmit={(e) => { e.preventDefault(); setAwOk(null); const amt = toInr(parseFloat(awAmount) || 0, currency); if (!(amt > 0)) { setAwErr("Amount must be more than zero — please enter the amount to withdraw."); setAwReview(false); return; } if (!awNote.trim()) { setAwErr("Please write a short note / reason for this withdrawal — the customer sees it in the notice."); setAwReview(false); return; } const bal = sellerFinance.data?.availableBalance ?? selectedSeller.walletBalance; if (amt > bal) { setAwErr(`Not enough wallet balance for this withdrawal: it needs ${fmtExact(amt)} but the available balance is ${fmtExact(bal)}.`); setAwReview(false); return; } setAwErr(null); setAwReview(true); }}>
                <h4 className="font-display font-bold text-[var(--text)]">🏦 {t("wp.adminWithdraw")}</h4>
                <p className="mt-1 text-xs leading-snug text-[var(--dim)]">{t("wp.adminWithdrawSub")}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label={`${t("w.amount")} (${currency === "INR" ? "₹" : currency === "USD" ? "$" : "₮"})`}><input type="number" inputMode="decimal" min={0} step="any" value={awAmount} onChange={(e) => { setAwAmount(e.target.value); setAwReview(false); }} className={inputCls} aria-label="Amount to withdraw from seller wallet" /></Field>
                  <Field label={t("wp.noteReason")}><input value={awNote} onChange={(e) => { setAwNote(e.target.value); setAwReview(false); }} className={inputCls} aria-label="Reason for admin withdrawal" /></Field>
                </div>
                {awErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {awErr}</p>}
                {awOk && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {awOk}</p>}
                {!awReview ? (
                  <button type="submit" disabled={adminWithdraw.isPending} className="mt-3 rounded-lg bg-rose-600 px-4 py-2 font-display text-sm font-bold text-white disabled:opacity-50">{t("wp.reviewWithdraw")}</button>
                ) : (
                  <div className="mt-3 rounded-xl border-2 border-rose-400/50 bg-[var(--danger-bg)] p-3" role="group" aria-label={t("wp.adminWithdraw")}>
                    <dl className="flex flex-col gap-1.5 text-sm">
                      <div className="flex flex-wrap gap-x-2"><dt className="text-[var(--dim)]">{t("wp.customer")}:</dt><dd className="font-semibold text-[var(--text)]">{selectedSeller.name}{selectedSeller.storeName ? ` · ${selectedSeller.storeName}` : ""}</dd></div>
                      <div className="flex flex-wrap gap-x-2"><dt className="text-[var(--dim)]">{t("fin.available")}:</dt><dd className="font-display font-bold text-[var(--text)]">{fmtExact(sellerFinance.data?.availableBalance ?? selectedSeller.walletBalance)}</dd></div>
                      <div className="flex flex-wrap gap-x-2"><dt className="text-[var(--dim)]">{t("wp.deduct")}:</dt><dd className="font-display font-bold text-[var(--text)]">− {fmtExact(toInr(parseFloat(awAmount) || 0, currency))}</dd></div>
                      <div className="flex flex-wrap gap-x-2"><dt className="text-[var(--dim)]">{t("wp.afterBalance")}:</dt><dd className="font-display font-bold text-[var(--text)]">{fmtExact((sellerFinance.data?.availableBalance ?? selectedSeller.walletBalance) - toInr(parseFloat(awAmount) || 0, currency))}</dd></div>
                      <div className="flex flex-wrap gap-x-2"><dt className="text-[var(--dim)]">{t("wp.noteReason")}:</dt><dd className="font-semibold text-[var(--text)]">{awNote}</dd></div>
                    </dl>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" aria-label="Confirm admin withdrawal from seller wallet" disabled={adminWithdraw.isPending} onClick={() => adminWithdraw.mutate()} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">✓ {t("wp.confirmWithdraw")}</button>
                      <button type="button" aria-label="Cancel admin withdrawal" disabled={adminWithdraw.isPending} onClick={() => setAwReview(false)} className={ghostBtn + " px-3 py-2 text-sm"}>{t("adm.cancel")}</button>
                    </div>
                  </div>
                )}
              </form>
                <h4 className="mt-5 font-display font-bold text-[var(--text)]">{t("adm.walletRequests")} ({(walletRequests.data?.requests ?? []).filter((r) => r.sellerId === selectedSeller.id && r.status === "pending").length} pending)</h4>
                {payOk && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {payOk}</p>}{editDepOk && <p role="status" className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900"><span>✓ {editDepOk}</span><button type="button" aria-label="Dismiss" onClick={() => setEditDepOk(null)} className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5">×</button></p>}
                {(walletRequests.data?.requests ?? []).filter((r) => r.sellerId === selectedSeller.id).length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noWalletRequests")}</p>
                ) : (
                  <div className="mt-2 flex flex-col gap-2">
                    {(walletRequests.data?.requests ?? []).filter((r) => r.sellerId === selectedSeller.id).map((r) => (
                      <div key={r.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span aria-hidden>{r.type === "deposit" ? "⬇️" : r.type === "admin_credit" ? "💰" : "⬆️"}</span>
                          <strong className="text-[var(--text)]">{r.type === "deposit" ? t("w.typeDeposit") : r.type === "admin_credit" ? t("w.typeAdminCredit") : r.type === "admin_withdraw" ? t("wp.typeAdminWithdrawRow") : r.type === "order_payment" ? t("w.typeOrderPayment") : t("w.typeWithdraw")} · {fmtExact(r.amount)}</strong>
                          <StatusBadge status={r.status} />
                          <span className="ml-auto text-xs text-[var(--dim)]">{new Date(r.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="mt-1 text-sm text-[var(--dim)]">{r.method}{r.note ? ` · ${r.note}` : ""}{r.hasScreenshot ? ` · 📷 ${t("dep.shotAttached")}` : ""}<WalletRefLines reference={r.reference} details={r.details} /></p>
                        {r.hasScreenshot && <div className="mt-1.5"><DepositScreenshotView txId={r.id} adminId={user.id} /></div>}
                        {r.status === "paid" && (
                          <p className="mt-1 text-sm font-semibold text-[var(--success-text-soft)]">✓ {t("status.paid")}{r.paidAt ? ` · ${t("wp.paidOn")}: ${new Date(r.paidAt).toLocaleString()}` : ""}{r.paymentReference ? ` · ${t("wp.paymentRefWord")}: ${r.paymentReference}` : ""}</p>
                        )}
                        {r.status === "pending" && r.type === "withdraw" && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" aria-label={`Pay and withdraw wallet request ${r.id}`} disabled={payWithdraw.isPending} onClick={() => { setPayTargetId(payTargetId === r.id ? null : r.id); setPayErr(null); setPayOk(null); setPayRef(""); }} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">💸 {t("wp.payBtn")}</button>
                            <button type="button" aria-label={`Reject wallet request ${r.id}`} disabled={reviewWallet.isPending} onClick={() => reviewWallet.mutate({ txId: r.id, decision: "reject" })} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✕ {t("adm.reject")}</button>
                          </div>
                        )}
                        {r.status === "pending" && r.type === "deposit" && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" aria-label={`Approve wallet request ${r.id}`} disabled={reviewWallet.isPending || editDepositAmount.isPending} onClick={() => reviewWallet.mutate({ txId: r.id, decision: "approve" })} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✓ {t("adm.approve")}</button>
                            {renderEditDeposit(r)}
                            <button type="button" aria-label={`Reject wallet request ${r.id}`} disabled={reviewWallet.isPending} onClick={() => reviewWallet.mutate({ txId: r.id, decision: "reject" })} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✕ {t("adm.reject")}</button>
                          </div>
                        )}
                        {r.status === "pending" && r.type === "withdraw" && (r.pendingOrderCount ?? 0) > 0 && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">⚠ This seller has {r.pendingOrderCount} pending/shipped order{(r.pendingOrderCount ?? 0) > 1 ? "s" : ""} ({fmtExact(r.pendingOrderAmount ?? 0)}). Complete the order first, then withdraw.</p>}{r.status === "rejected" && r.note && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{r.note}</p>}{rejectTargetId === r.id && r.status === "pending" && <div onClick={(e) => e.stopPropagation()} className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3"><p className="text-sm font-bold text-rose-800">Reject this {r.type === "withdraw" ? "withdrawal" : "deposit"} of {fmtExact(r.amount)}?</p><div className="mt-2 flex flex-wrap gap-2">{(r.type === "withdraw" ? ["You have a pending order. Please complete it before withdrawing.", "Withdrawal details do not match. Please check and submit again.", "Insufficient available balance for this withdrawal."] : ["Payment proof is not clear. Please upload a clear screenshot.", "The amount does not match the payment proof.", "Transaction details could not be verified. Please check and submit again."]).map((q) => <button key={q} type="button" onClick={() => setRejectReasonText(q)} className="rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700">{q}</button>)}</div><input value={rejectReasonText} onChange={(e) => setRejectReasonText(e.target.value)} placeholder="Reason for the seller (shown to them)" className="mt-2 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--text)]" aria-label="Rejection reason" /><div className="mt-2 flex gap-2"><button type="button" disabled={reviewWallet.isPending} onClick={() => reviewWallet.mutate({ txId: r.id, decision: "reject", reason: rejectReasonText.trim() || undefined })} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{reviewWallet.isPending ? "Rejecting…" : "Confirm Reject"}</button><button type="button" onClick={() => setRejectTargetId(null)} className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold text-[var(--text)]">Cancel</button></div></div>}{payTargetId === r.id && r.status === "pending" && r.type === "withdraw" && (
                          <PayWithdrawPanel request={r} paymentRef={payRef} onPaymentRefChange={setPayRef} busy={payWithdraw.isPending} error={payErr} onConfirm={() => payWithdraw.mutate({ txId: r.id, paymentReference: payRef })} onCancel={() => { setPayTargetId(null); setPayErr(null); }} />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>)}
              {sellerTab === "chat" && (<div role="tabpanel">
                            <CustomerChatPanel adminId={user.id} userId={selectedSeller.id} customerName={selectedSeller.storeName ?? selectedSeller.name} />
              </div>)}
            </>)}
          </div>)}

          {section === "users" && (<div>
            {selectedBuyer ? (<>
              <button type="button" onClick={() => setSelectedBuyerId(null)} className={ghostBtn + " px-3 py-2 text-xs"}>{t("adm.backToUsers")}</button>
              {/* Summary header — tidy labelled rows in a clean grid,
                  nothing crammed onto one line. Details live in the tabs. */}
              <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-start gap-3">
                  <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-display text-lg font-extrabold text-[var(--accent)]">{selectedBuyer.name.charAt(0).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display text-lg font-bold leading-snug text-[var(--text)]">{selectedBuyer.name}</h3>
                    <p className="mt-0.5 text-sm text-[var(--dim)]">{t("adm.sec.users")}</p>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-[var(--border)] pt-3 min-[520px]:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.loginId")}</dt>
                    <dd className="mt-0.5 break-all text-sm font-semibold text-[var(--text)]">{selectedBuyer.email ?? (selectedBuyer.phone ? `${fmtPhone(selectedBuyer.phone, selectedBuyer.country)}` : "—")}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("sa.phone")}</dt>
                    <dd className="mt-0.5 break-words text-sm font-semibold text-[var(--text)]">{selectedBuyer.phone ? `${fmtPhone(selectedBuyer.phone, selectedBuyer.country)}` : "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.buyerOrders")}</dt>
                    <dd className="mt-0.5 font-display text-base font-extrabold text-[var(--text)]">{buyerStatById.get(selectedBuyer.id)?.orderCount ?? 0}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.buyerSpent")}</dt>
                    <dd className="mt-0.5 font-display text-base font-extrabold text-[var(--text)]">{fmt(buyerStatById.get(selectedBuyer.id)?.totalSpent ?? 0)}</dd>
                  </div>
                </dl>
              </div>
              {/* Section tabs — only ONE section's content shows at a time */}
              <div className="scrollbar-none mt-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label={selectedBuyer.name}>
                {([
                  { id: "personal", label: t("tab.personal") },
                  { id: "orders", label: `${t("tab.orders")} (${selectedBuyerOrders.length})` },
                  { id: "chat", label: t("tab.chat") },
                ] as Array<{ id: BuyerDetailTab; label: string }>).map((tb) => (
                  <button key={tb.id} type="button" role="tab" aria-selected={buyerTab === tb.id} aria-label={tb.label} onClick={() => setBuyerTab(tb.id)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold ${buyerTab === tb.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"}`}>
                    {tb.label}
                    {tb.id === "chat" && awaitingChat.has(selectedBuyer.id) && <span className="rounded-full bg-[var(--alert)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--alert-ink)]">●</span>}
                  </button>
                ))}
              </div>
              {buyerTab === "personal" && (<div role="tabpanel">
                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <h4 className="font-display font-bold text-[var(--text)]">{t("tab.personal")}</h4>
                  <dl className="mt-2 flex flex-col gap-1 text-sm">
                    {[[t("sa.fullName"), selectedBuyer.name], [t("acc.country"), selectedBuyer.country ?? t("acc.notSet")], [t("adm.loginId"), selectedBuyer.email ?? (selectedBuyer.phone ? `${fmtPhone(selectedBuyer.phone, selectedBuyer.country)}` : null)], [t("sa.phone"), selectedBuyer.phone ? `${fmtPhone(selectedBuyer.phone, selectedBuyer.country)}` : null], ["Gmail", selectedBuyer.email]].filter(([, v]) => v).map(([k, v]) => (<div key={k} className="flex gap-2"><dt className="shrink-0 text-[var(--dim)]">{k}:</dt><dd className="break-words">{v}</dd></div>))}
                  </dl>
                </div>
                {renderSetUserPassword({ id: selectedBuyer.id, name: selectedBuyer.name })}
                <div className="mt-5 rounded-xl border border-rose-300 bg-[var(--danger-bg)] p-4">
                  <button type="button" aria-label={`Delete buyer account ${selectedBuyer.name}`} onClick={() => setDeleteTarget({ id: selectedBuyer.id, role: "buyer", title: selectedBuyer.name, detail: `${selectedBuyer.email ?? ""} · ${selectedBuyer.phone ? `${fmtPhone(selectedBuyer.phone, selectedBuyer.country)}` : ""}` })} className="rounded-lg bg-rose-600 px-4 py-2 font-display text-sm font-bold text-white">{t("del.buyerBtn")}</button>
                </div>
              </div>)}
              {buyerTab === "orders" && (<div role="tabpanel">
                <h4 className="mt-4 font-display font-bold text-[var(--text)]">{t("buyer.ordersHead")} ({selectedBuyerOrders.length})</h4>
                {selectedBuyerOrders.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">{t("buyer.noOrders")}</p>
                ) : (
                  <div className="mt-2 flex flex-col gap-3">
                    {selectedBuyerOrders.map((o) => (
                      <div key={o.id}>
                        <OrderCard order={o} codActor={{ role: "admin", id: user.id }} />
                        {o.hasPaymentProof && <div className="px-1 pt-1.5"><OrderPaymentProofView orderId={o.id} adminId={user.id} /></div>}
                        {o.paymentStatus === "pending" ? (
                          <div className="px-1">{renderPaymentGate(o)}</div>
                        ) : (
                          <div className="mt-1 flex items-center gap-2 px-1">
                            <label htmlFor={`buyer-status-${o.id}`} className="text-xs font-medium text-[var(--dim)]">{t("adm.statusWord")}</label>
                            <select id={`buyer-status-${o.id}`} value={o.status} aria-label={`Change status of order ${o.id}`} onChange={(e) => setStatus.mutate({ orderId: o.id, status: e.target.value as (typeof ORDER_STATUSES)[number] })} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm">{ORDER_STATUSES.map((s) => (<option key={s}>{s}</option>))}</select>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>)}
              {buyerTab === "chat" && (<div role="tabpanel">
                <CustomerChatPanel adminId={user.id} userId={selectedBuyer.id} customerName={selectedBuyer.name} />
              </div>)}
            </>) : (<>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.sec.users")} <span className="text-[var(--dim)]">({ov.users.length})</span></h3>
              <input type="search" enterKeyHint="search" autoComplete="off" value={userSearch} onChange={(e) => setUserSearch(e.target.value)} placeholder={t("adm.searchUsersPh")} className={inputCls + " ml-auto w-full rounded-full! px-4! sm:w-72"} aria-label="Search customers by name, email or phone" />
            </div>
            {userSearch.trim() !== "" && userList.length === 0 && ov.users.length > 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noUserMatch")}</p>}
            <div className="mt-3 grid gap-2 xl:grid-cols-2 xl:items-start">{userList.map((u) => { const st = buyerStatById.get(u.id); return (<div key={u.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><strong className="text-[var(--text)]">{u.name}</strong><span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-semibold capitalize">{u.role}</span>{u.role === "seller" && <StatusBadge status={u.verificationStatus} />}{awaitingChat.has(u.id) && <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--alert-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--alert)]">{t("chat.waiting")}<NewBadge /></span>}<span className="ml-auto text-xs text-[var(--dim)]">{u.email ?? ""}{u.phone ? ` · ${fmtPhone(u.phone, u.country)}` : ""}</span></div>
              {u.storeName && <p className="mt-1 text-xs text-[var(--dim)]">{t("acc.storeWord")}: {u.storeName}</p>}
              {u.role === "buyer" && <p className="mt-1 text-xs text-[var(--dim)]">{t("adm.buyerOrders")}: {st?.orderCount ?? 0} · {t("adm.buyerSpent")}: {fmt(st?.totalSpent ?? 0)}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {u.role === "buyer" && <button type="button" aria-label={`View buyer ${u.name}`} onClick={() => { setSelectedBuyerId(u.id); setBuyerTab("personal"); }} className={primaryBtn + " px-3 py-1.5 text-xs"}>{t("adm.viewBuyer")}</button>}
                {u.role === "buyer" && <button type="button" aria-label={`Open chat with ${u.name}`} onClick={() => { setSelectedBuyerId(u.id); setBuyerTab("chat"); }} className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("chat.openBtn")}{awaitingChat.has(u.id) ? " ●" : ""}</button>}
                {u.role === "seller" && <button type="button" aria-label={`Open chat with ${u.name}`} onClick={() => { setSection("sellers"); setSelectedSellerId(u.id); setSellerTab("chat"); }} className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("chat.openBtn")}{awaitingChat.has(u.id) ? " ●" : ""}</button>}
                {u.role === "seller" && <button type="button" aria-label={`Open seller ${u.name}`} onClick={() => { setSection("sellers"); setSelectedSellerId(u.id); setSellerTab("personal"); setQuickQty({}); setQuickErr(null); setQuickOk(null); setNoticeResult(null); setNoticeOpenOrderId(null); }} className={primaryBtn + " px-3 py-1.5 text-xs"}>{t("adm.viewSeller")}</button>}
                {u.role === "buyer" && <button type="button" aria-label={`Delete buyer account ${u.name}`} onClick={() => setDeleteTarget({ id: u.id, role: "buyer", title: u.name, detail: `${u.email ?? ""} · ${u.phone ? `${fmtPhone(u.phone, u.country)}` : ""}` })} className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-bold text-rose-600">{t("del.buyerBtn")}</button>}
                {u.role === "seller" && <button type="button" aria-label={`Delete seller account ${u.name}`} onClick={() => { const a = apps.find((x) => x.id === u.id); setDeleteTarget({ id: u.id, role: "seller", title: u.name, detail: `${a?.storeName ?? u.storeName ?? ""} · ${u.email ?? ""} · ${u.phone ? `${fmtPhone(u.phone, u.country)}` : ""}` }); }} className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-bold text-rose-600">{t("del.sellerBtn")}</button>}
              </div>
            </div>); })}</div>
            </>)}
          </div>)}

          {section === "products" && (<div>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.products")} <span className="text-[var(--dim)]">({products.data?.products.length ?? 0})</span></h3>
              <div className="flex gap-1.5" role="group" aria-label={t("adm.products")}>
                {([{ id: "list" as const, label: t("adm.products") }, { id: "tools" as const, label: `🧰 ${t("adm.tools")}` }]).map((tb) => (
                  <button key={tb.id} type="button" aria-pressed={prodTab === tb.id} onClick={() => setProdTab(tb.id)} className={`rounded-full px-4 py-2 text-sm font-bold transition ${prodTab === tb.id ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}>{tb.label}</button>
                ))}
              </div>
              <button type="button" onClick={() => { setProdTab("list"); startNew(); }} className={primaryBtn + " ml-auto"}>{t("adm.addProduct")}</button>
            </div>
            {prodTab === "tools" && (<>
              {renderPriceRefreshCard()}
              {renderBulkGenerateCard()}
              {renderTrustedImportCard()}
            </>)}
            {prodTab === "list" && (<>
            {showForm && (<form className="mt-3 grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); upsert.mutate(); }}>
              <Field label={t("adm.pName")}><input required value={pform.name} onChange={(e) => setPform({ ...pform, name: e.target.value })} className={inputCls} aria-label="Product name" /></Field>
              <Field label={t("adm.pCategory")}><select value={pform.category} onChange={(e) => setPform({ ...pform, category: e.target.value })} className={inputCls} aria-label="Product category">{CATEGORIES.filter((c) => c !== "All").map((c) => (<option key={c}>{c}</option>))}</select></Field>
              <div className="sm:col-span-2"><Field label={t("adm.pDesc")}><textarea value={pform.description} onChange={(e) => setPform({ ...pform, description: e.target.value })} rows={2} className={inputCls} aria-label="Product description" /></Field></div>
              <Field label={t("adm.pBase")}><input required type="number" inputMode="numeric" min={1} value={pform.basePrice} onChange={(e) => setPform({ ...pform, basePrice: e.target.value })} className={inputCls} aria-label="Base price in rupees" /></Field>
              <Field label={t("adm.pOld")}><input type="number" inputMode="numeric" min={0} value={pform.oldPrice} onChange={(e) => setPform({ ...pform, oldPrice: e.target.value })} className={inputCls} aria-label="Old price in rupees" /></Field>
              <Field label={t("adm.pProfit")}><input required type="number" inputMode="numeric" min={0} max={200} value={pform.profitPercent} onChange={(e) => setPform({ ...pform, profitPercent: e.target.value })} className={inputCls} aria-label="Profit percent" /></Field>
              <Field label={t("adm.pStock")}><input required type="number" inputMode="numeric" min={0} value={pform.stock} onChange={(e) => setPform({ ...pform, stock: e.target.value })} className={inputCls} aria-label="Stock quantity" /></Field>
              {pform.basePrice && <p className="text-sm text-[var(--dim)] sm:col-span-2">{t("adm.preview")} {fmt(parseInt(pform.basePrice, 10) || 0)} + {fmt(Math.round(((parseInt(pform.basePrice, 10) || 0) * (parseInt(pform.profitPercent, 10) || 0)) / 100))} = {t("adm.buyerPriceEq")} <strong className="text-[var(--text)]">{fmt((parseInt(pform.basePrice, 10) || 0) + Math.round(((parseInt(pform.basePrice, 10) || 0) * (parseInt(pform.profitPercent, 10) || 0)) / 100))}</strong></p>}
              <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={upsert.isPending} className={primaryBtn}>{editing ? t("adm.saveChanges") : t("adm.addProduct")}</button><button type="button" onClick={() => { setShowForm(false); setEditing(null); }} className={ghostBtn}>{t("adm.cancel")}</button></div>
              {upsert.error && <p className="text-sm text-rose-600 sm:col-span-2">{String(upsert.error)}</p>}
            </form>)}
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t("bgen.srcAll")}>
              {(["all", "curated", "bulk"] as const).map((f) => (
                <button key={f} type="button" role="radio" aria-checked={prodSourceFilter === f} aria-label={t(f === "all" ? "bgen.srcAll" : f === "curated" ? "bgen.srcCurated" : "bgen.srcBulk")} onClick={() => setProdSourceFilter(f)} className={`rounded-full border px-3 py-1.5 text-xs font-bold ${prodSourceFilter === f ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]" : "border-[var(--border)]"}`}>
                  {t(f === "all" ? "bgen.srcAll" : f === "curated" ? "bgen.srcCurated" : "bgen.srcBulk")} ({f === "all" ? (products.data?.products.length ?? 0) : (products.data?.products ?? []).filter((p) => (p.source ?? "curated") === f).length})
                </button>
              ))}
            </div>
            <div className="mt-3 grid gap-2 xl:grid-cols-2 2xl:grid-cols-3">{(products.data?.products ?? []).filter((pr) => prodSourceFilter === "all" || (pr.source ?? "curated") === prodSourceFilter).map((pr) => (<div key={pr.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"><div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg"><ProductImage product={pr} /></div><div className="min-w-[9rem] flex-1"><p className="line-clamp-2 text-sm font-semibold text-[var(--text)] sm:line-clamp-1">{pr.name}{pr.source === "bulk" && <span className="ml-2 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 align-middle text-[10px] font-bold text-[var(--accent-strong)]">{t("bgen.badge")}</span>}</p><p className="text-xs text-[var(--dim)]">{pr.category} · {t("shop.base")} {fmt(pr.basePrice)} · {fmt(pr.buyerPrice)} · {t("sd.profit")} {pr.profitPercent}% · {t("shop.stock")} {pr.stock}</p></div><button type="button" aria-label={`Edit ${pr.name}`} onClick={() => startEdit(pr)} className="px-2 py-2 text-sm font-semibold text-[var(--accent)]">{t("adm.edit")}</button>{confirmDeleteId === pr.id ? <><button type="button" aria-label={`Confirm delete ${pr.name}`} onClick={() => { delProduct.mutate(pr.id); setConfirmDeleteId(null); }} className="rounded-md bg-rose-600 px-2 py-2 text-sm font-semibold text-white">{t("adm.confirmQ")}</button><button type="button" aria-label={`Cancel delete ${pr.name}`} onClick={() => setConfirmDeleteId(null)} className="px-2 py-2 text-sm font-semibold text-[var(--dim)]">{t("adm.cancel")}</button></> : <button type="button" aria-label={`Delete ${pr.name}`} onClick={() => setConfirmDeleteId(pr.id)} className="px-2 py-2 text-sm font-semibold text-rose-600">{t("adm.delete")}</button>}</div>))}</div>
            </>)}
          </div>)}

          {section === "sellerProducts" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("adm.sec.sellerProducts")} ({spRows.length})</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">{t("sp.sub")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t("sp.product")}><input type="search" enterKeyHint="search" autoComplete="off" value={spSearch} onChange={(e) => setSpSearch(e.target.value)} placeholder={t("sp.searchPh")} className={inputCls} aria-label="Search seller products by product, seller or store" /></Field>
              <Field label={t("sp.seller")}>
                <select value={spSellerFilter} onChange={(e) => setSpSellerFilter(e.target.value)} className={inputCls} aria-label="Filter seller products by seller or store">
                  <option value="all">{t("sp.allSellers")}</option>
                  {spSellerOptions.map((r) => (<option key={r.sellerId} value={r.sellerId}>{r.storeName ?? r.sellerName} ({r.sellerName})</option>))}
                </select>
              </Field>
            </div>
            <p className="mt-3 text-sm font-semibold text-[var(--text)]">{spFiltered.length} {t("sp.items")}</p>
            {spRows.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">{t("sp.empty")}</p>
            ) : spFiltered.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">{t("sp.noMatch")}</p>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                {spFiltered.map((r) => (
                  <div key={r.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <strong className="text-sm text-[var(--text)]">{r.productName}</strong>
                      <span className="text-xs text-[var(--dim)]">{r.category}</span>
                      <span className="ml-auto font-display text-sm font-bold text-[var(--text)]">{fmt(r.sellingPrice)}</span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--dim)]">
                      {t("sp.store")}: <strong className="text-[var(--text)]">{r.storeName ?? "—"}</strong> · {t("sp.seller")}: {r.sellerName} · {t("sp.base")}: {fmt(r.basePrice)} · {t("sp.profitPct")}: <strong className="text-[var(--accent)]">{r.profitPercent}%</strong> (+{fmt(r.profitAmount)}) · {t("sp.addedOn")}: {new Date(r.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>)}

          {section === "profit" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("adm.sec.profit")} — {t("bulk.title")}</h3>
            {renderBulkProfitPanel()}
          </div>)}

          {section === "orders" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-extrabold text-[var(--text)]"><span>{t("adm.orders")} ({ov.orders.length})</span>{actCounts.orders > 0 && <button type="button" aria-label={`${actCounts.orders} ${t("act.newCount")} — ${t("adm.orders")}`} aria-pressed={ordersCardFilter === "new"} onClick={() => { setOrdersShopKey(null); setOrdersShowAll(false); setOrdersCardFilter("new"); }} className="rounded-full bg-[var(--alert)] px-2.5 py-1 text-xs font-bold text-[var(--alert-ink)] shadow-sm transition hover:opacity-90">{actCounts.orders} {t("act.newCount")} →</button>}</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 min-[560px]:grid-cols-4" role="group" aria-label={t("adm.orders")}>
              {([
                { id: "all" as const, label: t("adm.totalOrders"), value: ordCounts.total, alert: false },
                { id: "completed" as const, label: t("adm.completedOrders"), value: ordCounts.completed, alert: false },
                { id: "pending" as const, label: t("adm.pendingOrders"), value: ordCounts.pending, alert: ordCounts.pending > 0 },
                { id: "shipment" as const, label: t("adm.shippedOrders"), value: ordCounts.shipped, alert: false },
              ]).map((c) => {
                // Total opens the flat all-orders list; a bucket opens
                // only that bucket's orders across all shops. The active
                // card gets an accent ring so the open filter is visible.
                const active = c.id === "all" ? ordersShowAll && !ordersCardFilter : ordersCardFilter === c.id;
                return (
                  <button key={c.id} type="button" aria-label={`${c.label}: ${c.value}`} aria-pressed={active} onClick={() => {
                    setOrdersShopKey(null);
                    if (c.id === "all") { setOrdersCardFilter(null); setOrdersShowAll(true); }
                    else { setOrdersShowAll(false); setOrdersCardFilter(c.id); }
                  }} className={`rounded-xl border p-3 text-center transition-shadow hover:shadow-md ${active ? "border-[var(--accent)] ring-2 ring-[var(--accent)]" : c.alert ? "border-[var(--alert)]" : "border-[var(--border)]"} ${c.alert ? "bg-[var(--alert-bg)]" : "bg-[var(--surface)]"}`}>
                    <span className="block font-display text-xl font-extrabold text-[var(--text)]">{c.value}</span>
                    <span className={`mt-0.5 block text-xs font-semibold ${c.alert ? "text-[var(--alert)]" : "text-[var(--dim)]"}`}>{c.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs leading-snug text-[var(--dim)]">{t("act.noDeleteNote")}</p>
            {reviewErr && <p role="alert" className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">⚠ {reviewErr}</p>}
            {ordersByShop.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noOrders")}</p>
            ) : ordersCardFilter ? (
              <div className="mt-3">
                <div className="flex flex-wrap gap-2"><button type="button" aria-label={t("aord.backToShops")} onClick={() => setOrdersCardFilter(null)} className={ghostBtn + " px-3 py-2 text-xs"}>{t("aord.backToShops")}</button><button type="button" aria-label={t("aord.viewAll")} onClick={() => { setOrdersCardFilter(null); setOrdersShowAll(true); }} className={ghostBtn + " px-3 py-2 text-xs"}>{t("aord.viewAll")} ({ov.orders.length})</button></div>
                <h4 className="mt-3 font-display font-bold text-[var(--text)]">
                  {ordersCardFilter === "new" ? `✦ ${t("act.newCount")} ${t("adm.orders")}` : ordersCardFilter === "pending" ? `📦 ${t("sord.secPending")}` : ordersCardFilter === "shipment" ? `🚚 ${t("sord.secShipment")}` : `✅ ${t("sord.secCompleted")}`} ({ordersByCard[ordersCardFilter].length})
                </h4>
                {ordersByCard[ordersCardFilter].length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">{t("sord.sectionEmpty")}</p>
                ) : renderOrdersGroupedBySeller(ordersByCard[ordersCardFilter])}
              </div>
            ) : selectedShopGroup && !ordersShowAll ? (
              <div className="mt-3">
                <button type="button" aria-label={t("aord.backToShops")} onClick={() => { setOrdersShopKey(null); setOrdersCardFilter(null); }} className={ghostBtn + " px-3 py-2 text-xs"}>{t("aord.backToShops")}</button>
                {/* Compact shop header — whose orders these are: shop
                    name first, then the seller and their Login ID */}
                <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex items-start gap-3">
                    <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-display text-lg font-extrabold text-[var(--accent)]">{selectedShopGroup.shopName.charAt(0).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                      <h4 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold leading-snug text-[var(--text)]">{selectedShopGroup.shopName}{selectedShopGroup.newCount > 0 && <span className="inline-flex items-center gap-1"><NewBadge /><span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--gold-ink)]">{selectedShopGroup.newCount} {t("act.newCount")}</span></span>}{selectedShopGroup.isDeleted && <span className="rounded-full bg-[var(--danger-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--danger-text-800)]">{t("aord.deletedCustomer")}</span>}</h4>
                      {selectedShopGroup.isUnassigned ? (
                        <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{t("aord.unassignedNote")}</p>
                      ) : (
                        <>
                          {selectedShopGroup.sellerName && <p className="mt-0.5 break-words text-sm font-medium text-[var(--text)]">{selectedShopGroup.sellerName}</p>}
                          <p className="mt-0.5 break-all text-sm text-[var(--dim)]">{t("adm.loginId")}: <strong className="text-[var(--text)]">{selectedShopGroup.loginId}</strong></p>
                          {selectedShopGroup.contact && <p className="break-words text-sm text-[var(--dim)]">{selectedShopGroup.contact}</p>}
                        </>
                      )}
                      {selectedShopGroup.latestAt && <p className="mt-1 text-xs text-[var(--dim)]">{t("aord.latestOrder")}: {new Date(selectedShopGroup.latestAt).toLocaleString()}</p>}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={selectedShopGroup.shopName}>
                    <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--text)]">{t("adm.totalOrders")}: {selectedShopGroup.total}</span>
                    <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--text)]">📦 {t("sord.secPending")}: {selectedShopGroup.pending}</span>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${selectedShopGroup.shipment > 0 ? "bg-[var(--amber-bg)] text-[var(--text)] ring-1 ring-[var(--gold)]" : "bg-[var(--surface-alt)] text-[var(--text)]"}`}>🚚 {t("sord.secShipment")}: {selectedShopGroup.shipment}</span>
                    <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--text)]">✅ {t("sord.secCompleted")}: {selectedShopGroup.completed}</span>
                    {selectedShopGroup.cancelled > 0 && <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--dim)]">✕ {trStatus(lang, "Cancelled")}: {selectedShopGroup.cancelled}</span>}
                  </div>
                </div>
                {/* ONLY this shop's orders, split into the three
                    working sections (+ Cancelled when present, so no
                    order ever disappears from the Admin's view) */}
                {selectedShopGroup.total === 0 ? (
                  <p className="mt-4 text-sm text-[var(--dim)]">{t("aord.noOrdersYet")}</p>
                ) : ([
                  { id: "pending", icon: "📦", label: t("sord.secPending"), list: selectedShopGroup.orders.filter((o) => o.status === "Pending" || o.status === "Confirmed") },
                  { id: "shipment", icon: "🚚", label: t("sord.secShipment"), list: selectedShopGroup.orders.filter((o) => o.status === "Shipped") },
                  { id: "completed", icon: "✅", label: t("sord.secCompleted"), list: selectedShopGroup.orders.filter((o) => o.status === "Delivered") },
                  ...(selectedShopGroup.cancelled > 0 ? [{ id: "cancelled", icon: "✕", label: trStatus(lang, "Cancelled"), list: selectedShopGroup.orders.filter((o) => o.status === "Cancelled") }] : []),
                ] as Array<{ id: string; icon: string; label: string; list: Order[] }>).map((sec) => (
                  <div key={sec.id} className="mt-5">
                    <h4 className="font-display font-bold text-[var(--text)]">{sec.icon} {sec.label} ({sec.list.length}){sec.id === "shipment" && sec.list.length > 0 && <span className="ml-2 rounded-full bg-[var(--amber-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">⏳ {t("sord.waitingApproval")}</span>}</h4>
                    {sec.list.length === 0 ? (
                      <p className="mt-2 text-sm text-[var(--dim)]">{t("sord.sectionEmpty")}</p>
                    ) : (
                      <div className="mt-2 grid gap-3 xl:grid-cols-2 xl:items-start">{sec.list.map((o) => renderAdminOrderRow(o, { showBuyer: true, hideSellerStrip: true }))}</div>
                    )}
                  </div>
                ))}
                <button type="button" aria-label={t("aord.viewAll")} onClick={() => { setOrdersCardFilter(null); setOrdersShowAll(true); }} className="mt-5 text-sm font-bold text-[var(--accent)]">{t("aord.viewAll")} ({ov.orders.length}) →</button>
              </div>
            ) : ordersShowAll ? (
              <div className="mt-3">
                <button type="button" aria-label={t("aord.backToShops")} onClick={() => { setOrdersShowAll(false); setOrdersCardFilter(null); }} className={ghostBtn + " px-3 py-2 text-xs"}>{t("aord.backToShops")}</button>
                <h4 className="mt-3 font-display font-bold text-[var(--text)]">{t("aord.allOrdersTitle")} ({ov.orders.length})</h4>
                {renderOrdersGroupedBySeller(ordersNewFirst)}
              </div>
            ) : (
              <div className="mt-3">
                <h4 className="font-display font-bold text-[var(--text)]">{t("aord.shopsTitle")} ({ordersByShop.length})</h4>
                <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{t("aord.shopsSub")}</p>
                <div className="mt-3">
                  <Field label={t("aord.searchShopsLabel")}>
                    <input type="search" enterKeyHint="search" autoComplete="off" value={ordersSearch} onChange={(e) => setOrdersSearch(e.target.value)} placeholder={t("aord.searchShopsPh")} className={inputCls} aria-label={t("aord.searchShopsLabel")} />
                  </Field>
                </div>
                {filteredShopGroups.length === 0 ? (
                  <p className="mt-3 text-sm text-[var(--dim)]">{t("aord.noShopMatch")}</p>
                ) : (
                  <div className="mt-3 flex flex-col gap-2">
                    {filteredShopGroups.map((g) => (
                      <button key={g.key} type="button" aria-label={`${t("aord.viewOrders")} — ${g.shopName}`} onClick={() => { setOrdersCardFilter(null); setOrdersShopKey(g.key); setOrdersShowAll(false); for (const o of g.orders) if (newOrderIdSet.has(o.id)) markSeen.mutate({ kind: "order", refId: o.id }); }} className={`w-full rounded-xl border bg-[var(--surface)] p-3 text-left ${g.newCount > 0 ? "border-[var(--gold)] bg-[var(--amber-bg)] ring-2 ring-[var(--gold)]/60" : g.shipment > 0 ? "border-[var(--gold)]/60" : "border-[var(--border)]"}`}>
                        <span className="flex items-start gap-3">
                          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-display text-base font-extrabold text-[var(--accent)]">{g.shopName.charAt(0).toUpperCase()}</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <strong className="font-display text-base text-[var(--text)]">{g.shopName}</strong>
                              {g.newCount > 0 && <span className="inline-flex items-center gap-1"><NewBadge /><span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--gold-ink)]">{g.newCount} {t("act.newCount")}</span></span>}
                              {g.isDeleted && <span className="rounded-full bg-[var(--danger-bg-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--danger-text-800)]">{t("aord.deletedCustomer")}</span>}
                              {g.shipment > 0 && <span className="rounded-full bg-[var(--amber-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">⏳ {g.shipment} {t("sord.waitingApproval")}</span>}
                              {g.total === 0 && <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">{t("aord.noOrdersYet")}</span>}
                            </span>
                            {g.isUnassigned ? (
                              <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">{t("aord.unassignedNote")}</span>
                            ) : (
                              <>
                                {g.sellerName && <span className="mt-0.5 block break-words text-xs font-medium text-[var(--text)]">{g.sellerName}</span>}
                                <span className="mt-0.5 block break-all text-xs text-[var(--dim)]">{t("adm.loginId")}: {g.loginId}{g.contact ? ` · ${g.contact}` : ""}</span>
                              </>
                            )}
                            {g.total > 0 && (
                              <span className="mt-1.5 flex flex-wrap gap-1.5">
                                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">{t("adm.totalOrders")}: {g.total}</span>
                                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">📦 {t("sord.secPending")}: {g.pending}</span>
                                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">🚚 {t("sord.secShipment")}: {g.shipment}</span>
                                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">✅ {t("sord.secCompleted")}: {g.completed}</span>
                              </span>
                            )}
                            {g.latestAt && <span className="mt-1 block text-xs text-[var(--dim)]">{t("aord.latestOrder")}: {new Date(g.latestAt).toLocaleString()}</span>}
                          </span>
                          <span className="shrink-0 text-sm font-bold text-[var(--accent)]"><span className="hidden min-[430px]:inline">{t("aord.viewOrders")} </span>→</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" aria-label={t("aord.viewAll")} onClick={() => { setOrdersCardFilter(null); setOrdersShowAll(true); }} className="mt-4 text-sm font-bold text-[var(--accent)]">{t("aord.viewAll")} ({ov.orders.length}) →</button>
              </div>
            )}
            {orderActionOk && <div role="status" className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-center justify-center gap-3 rounded-xl bg-emerald-600 px-4 py-3 text-center text-sm font-bold text-white shadow-xl"><span>✓ {orderActionOk}</span><button type="button" aria-label="Dismiss" onClick={() => setOrderActionOk(null)} className="shrink-0 rounded-full bg-white/20 px-2 py-0.5">×</button></div>}
            {orderActionConfirm && (
              <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !reviewShip.isPending && !setStatus.isPending && setOrderActionConfirm(null)}>
                <div role="alertdialog" aria-modal="true" aria-label="Confirm order action" className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                  <p className="font-display text-base font-extrabold text-[var(--text)]">{orderActionConfirm.action === "approve" ? "Approve and complete this order?" : orderActionConfirm.action === "return" ? "Return this order to Pending?" : `Mark this order ${orderActionConfirm.status}?`}</p>
                  <div className="mt-2 flex flex-col gap-1.5 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
                    <p className="flex justify-between gap-3"><span className="text-[var(--dim)]">Order</span><strong>#{orderActionConfirm.orderId}</strong></p>
                    <p className="flex justify-between gap-3"><span className="text-[var(--dim)]">Seller</span><strong className="truncate">{orderActionConfirm.sellerName}</strong></p>
                    <p className="flex justify-between gap-3"><span className="text-[var(--dim)]">Amount</span><strong>{fmt(orderActionConfirm.total)}</strong></p>
                    {orderActionConfirm.profit != null && <p className="flex justify-between gap-3"><span className="text-[var(--dim)]">{t("fin.profit")}</span><strong className="text-emerald-600">{fmt(orderActionConfirm.profit)}</strong></p>}
                  </div>
                  {reviewErr && <p role="alert" className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">⚠ {reviewErr}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={reviewShip.isPending || setStatus.isPending} onClick={() => { if (orderActionConfirm.action === "status") setStatus.mutate({ orderId: orderActionConfirm.orderId, status: orderActionConfirm.status! }); else reviewShip.mutate({ orderId: orderActionConfirm.orderId, decision: orderActionConfirm.action }); }} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{reviewShip.isPending || setStatus.isPending ? "Sending…" : orderActionConfirm.action === "approve" ? "Confirm Approve" : orderActionConfirm.action === "return" ? "Confirm Return" : `Confirm ${orderActionConfirm.status}`}</button>
                    <button type="button" disabled={reviewShip.isPending || setStatus.isPending} onClick={() => setOrderActionConfirm(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("adm.cancel")}</button>
                  </div>
                </div>
              </div>
            )}
            {noticeConfirm && noticeConfirm.orderId != null && (
              <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !sendNotice.isPending && setNoticeConfirm(null)}>
                <div role="alertdialog" aria-modal="true" aria-label="Confirm send notice" className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                  <p className="font-display text-base font-extrabold text-[var(--text)]">Send this notice?</p>
                  <p className="mt-1 text-xs font-semibold text-[var(--dim)]">Seller: {noticeConfirm.sellerName} · Order #{noticeConfirm.orderId}</p>
                  <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">{noticeConfirm.message}</p>
                  {noticeResult && !noticeResult.ok && <p role="alert" className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger-text-700)]">⚠ {noticeResult.text}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={sendNotice.isPending} onClick={() => sendNotice.mutate({ sellerId: noticeConfirm.sellerId, orderId: noticeConfirm.orderId ?? null, message: noticeConfirm.message, key: noticeConfirm.key ?? `order-${noticeConfirm.orderId}` })} className={goldBtn + " px-4 py-2 text-sm disabled:opacity-50"}>{sendNotice.isPending ? t("notice.sending") : "Confirm Send"}</button>
                    <button type="button" disabled={sendNotice.isPending} onClick={() => setNoticeConfirm(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("adm.cancel")}</button>
                  </div>
                </div>
              </div>
            )}
          </div>)}

          {section === "wallet" && (<div>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.sec.wallet")}</h3>
              <div className="flex gap-1.5" role="group" aria-label={t("adm.sec.wallet")}>
                {([
                  { id: "wallets" as const, label: `👛 ${t("adm.sec.sellers")}`, badge: 0 },
                  { id: "requests" as const, label: `🧾 ${t("adm.walletRequests")}`, badge: (walletRequests.data?.requests ?? []).filter((r) => r.status === "pending").length },
                ]).map((tb) => (
                  <button key={tb.id} type="button" aria-pressed={walletTab === tb.id} onClick={() => setWalletTab(tb.id)} className={`relative rounded-full px-4 py-2 text-sm font-bold transition ${walletTab === tb.id ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}>
                    {tb.label}
                    {tb.badge > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--alert)] px-1 text-[11px] font-extrabold text-[var(--alert-ink)] shadow">{tb.badge}</span>}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setSection("settings")} aria-label="Open Deposit Settings in Settings" className={ghostBtn + " ml-auto px-3 py-2 text-[13px]"}>💠 {t("dep.openSettings")}</button>
            </div>
            {walletTab === "wallets" && (<>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center"><p className="font-display text-base font-extrabold min-[400px]:text-lg">{fmtExact(ov.totalWalletBalance)}</p><p className="text-xs text-[var(--dim)]">{t("fin.available")} (all)</p></div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center"><p className="font-display text-base font-extrabold min-[400px]:text-lg">{fmtExact(ov.totalPendingAmount)}</p><p className="text-xs text-[var(--dim)]">{t("fin.pending")} (all)</p></div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center"><p className="font-display text-base font-extrabold min-[400px]:text-lg">{fmtExact(ov.totalUsedAmount)}</p><p className="text-xs text-[var(--dim)]">{t("fin.used")} (all)</p></div>
            </div>
            <div className="relative mt-4">
              <input type="search" enterKeyHint="search" autoComplete="off" value={walletSearch} onChange={(e) => setWalletSearch(e.target.value)} placeholder={t("aord.searchShopsPh")} className={inputCls + " w-full rounded-full! px-4! sm:w-72"} aria-label="Search seller wallets by shop or seller name" />
              {walletApps.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">{t("aord.noShopMatch")}</p>
              ) : (
                <div className="mt-2 grid gap-3 xl:grid-cols-2 xl:items-start">{walletApps.map((a) => { const grp = ordersByShop.find((g) => g.key === `shop-${a.id}`); const pendOrders = (grp?.orders ?? []).filter((o) => o.status === "Pending" || o.status === "Confirmed" || o.status === "Shipped"); const pendOnly = pendOrders.filter((o) => o.status !== "Shipped"); const shipOnly = pendOrders.filter((o) => o.status === "Shipped"); const paysOf = (o: Order) => { const inf = sellerInfoByOrder.get(o.id); return inf ? (inf.payable ?? Math.max(0, o.total - inf.profit)) : o.total; }; const profitOf = (o: Order) => sellerInfoByOrder.get(o.id)?.profit ?? 0; const pendAmt = pendOnly.reduce((n, o) => n + paysOf(o), 0); const pendProfit = pendOnly.reduce((n, o) => n + profitOf(o), 0); const shipAmt = shipOnly.reduce((n, o) => n + paysOf(o), 0); const shipProfit = shipOnly.reduce((n, o) => n + profitOf(o), 0); const depositNeeded = Math.max(0, pendAmt - (a.walletBalance ?? 0)); return (<div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"><div className="flex flex-wrap items-center gap-2"><AdminSellerLogo adminId={user.id} sellerId={a.id} hasFile={a.hasLogoFile} fallbackText={a.storeName ?? a.name} /><span className="min-w-0 flex-1"><strong className="block truncate">{a.storeName ?? a.name}</strong><span className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]"><span className="truncate">{a.name}</span><PlanBadge planId={(a as any).planId} bonusPct={(a as any).planBonusPct} /><FreezeBadge frozen={(a as any).accountFrozen} deadlineAt={(a as any).freezeDeadlineAt} /></span></span><button type="button" aria-label={`Send order to ${a.storeName ?? a.name}`} onClick={() => { setSection("sellers"); setSelectedSellerId(a.id); setSellerTab("orders"); setQuickQty({}); setQuickErr(null); setQuickOk(null); }} className={goldBtn + " shrink-0 px-3 py-1.5 text-xs"}>＋ Send Order</button></div><div className="mt-2"><FinanceSummary finance={finForApp(a)} compact /></div><button type="button" aria-label={`Pending orders of ${a.storeName ?? a.name}: ${pendOrders.length}`} onClick={() => { setOrdersShopKey(`shop-${a.id}`); setOrdersShowAll(false); setOrdersCardFilter(null); setSection("orders"); }} className="mt-2 flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl bg-[var(--amber-bg)] px-3 py-2 text-left text-sm"><span className="font-bold text-[var(--text)]">📦 Pending: {pendOnly.length} · Seller pays {fmtExact(pendAmt)}</span><span className={`text-xs font-bold ${depositNeeded > 0 ? "text-rose-600" : "text-emerald-600"}`}>Deposit needed {fmtExact(depositNeeded)}</span>{pendProfit > 0 && <span className="text-xs font-semibold text-emerald-600">Profit +{fmtExact(pendProfit)}</span>}<span className="text-xs font-semibold text-[var(--dim)]">Shipped: {shipOnly.length} · Seller pays {fmtExact(shipAmt)}{shipProfit > 0 ? ` · Profit +${fmtExact(shipProfit)}` : ""}</span><span aria-hidden className="text-xs font-bold text-[var(--gold)]">→</span></button></div>); })}</div>
              )}
            </div>
            </>)}
            {walletTab === "requests" && (() => {
              const allReqs = walletRequests.data?.requests ?? [];
              const isDep = (r: WalletRequest) => r.type === "deposit" || r.type === "admin_credit";
              const isWd = (r: WalletRequest) => r.type === "withdraw" || r.type === "admin_withdraw";
              const pendDep = allReqs.filter((r) => isDep(r) && r.status === "pending");
              const pendWd = allReqs.filter((r) => isWd(r) && r.status === "pending");
              const filtered = allReqs.filter((r) => walletReqFilter === "all" ? true : walletReqFilter === "deposits" ? isDep(r) : isWd(r));
              const sorted = [...filtered].sort((a, b) => { const ap = a.status === "pending" ? 0 : 1; const bp = b.status === "pending" ? 0 : 1; if (ap !== bp) return ap - bp; const an = newWalletIdSet.has(a.id) ? 1 : 0; const bn = newWalletIdSet.has(b.id) ? 1 : 0; if (an !== bn) return bn - an; return (b.createdAt ?? "").localeCompare(a.createdAt ?? ""); });
              const groups = [
                { key: "pending", title: "Pending — action needed", rows: sorted.filter((r) => r.status === "pending") },
                { key: "history", title: "History", rows: sorted.filter((r) => r.status !== "pending") },
              ].filter((g) => g.rows.length > 0);
              const shortDate = (v: string) => new Date(v).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
              return (<div className="mt-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => setWalletReqFilter("deposits")} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left">
                    <p className="text-xs font-bold text-[var(--dim)]">⬇ Pending deposits</p>
                    <p className="font-display text-base font-extrabold text-[var(--text)]">{pendDep.length} · {fmtExact(pendDep.reduce((a, r) => a + r.amount, 0))}</p>
                  </button>
                  <button type="button" onClick={() => setWalletReqFilter("withdrawals")} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left">
                    <p className="text-xs font-bold text-[var(--dim)]">⬆ Pending withdrawals</p>
                    <p className="font-display text-base font-extrabold text-[var(--text)]">{pendWd.length} · {fmtExact(pendWd.reduce((a, r) => a + r.amount, 0))}</p>
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter wallet requests">
                  {([
                    { id: "all" as const, label: "All", count: allReqs.length, pend: pendDep.length + pendWd.length },
                    { id: "deposits" as const, label: "Deposits", count: allReqs.filter(isDep).length, pend: pendDep.length },
                    { id: "withdrawals" as const, label: "Withdrawals", count: allReqs.filter(isWd).length, pend: pendWd.length },
                  ]).map((tb) => (
                    <button key={tb.id} type="button" aria-pressed={walletReqFilter === tb.id} onClick={() => setWalletReqFilter(tb.id)} className={`relative rounded-full px-4 py-1.5 text-sm font-bold transition ${walletReqFilter === tb.id ? "bg-[var(--accent)] text-[var(--accent-ink)] shadow" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                      {tb.label} ({tb.count})
                      {tb.pend > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--alert)] px-1 text-[11px] font-extrabold text-[var(--alert-ink)] shadow">{tb.pend}</span>}
                    </button>
                  ))}
                </div>
                {walletReqFilter !== "withdrawals" && pendDep.some((r) => r.type === "deposit") && (
                  <button type="button" disabled={deletePendingDeposits.isPending} onClick={(e) => { const b = e.currentTarget; if (b.dataset.armed === "1") { deletePendingDeposits.mutate(); } else { b.dataset.armed = "1"; b.textContent = "Confirm remove all? No notification will be sent"; } }} className="mt-2 rounded-lg bg-rose-600 px-3 py-1.5 text-[13px] font-bold text-white disabled:opacity-50">
                    {deletePendingDeposits.isPending ? "Removing…" : "Remove all pending deposit requests"}
                  </button>
                )}
                {payOk && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ {payOk}</p>}{editDepOk && <p role="status" className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900"><span>✓ {editDepOk}</span><button type="button" aria-label="Dismiss" onClick={() => setEditDepOk(null)} className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5">×</button></p>}
                {sorted.length === 0 ? <p className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-sm text-[var(--dim)]">{t("adm.noWalletRequests")}</p> : groups.map((g) => (
                  <div key={g.key} className="mt-2">
                    <h4 className="text-[13px] font-extrabold uppercase tracking-wide text-[var(--dim)]">{g.title} ({g.rows.length})</h4>
                    <div className="mt-1.5 grid gap-1.5 xl:grid-cols-2 xl:items-start">
                      {g.rows.map((r) => (
                        <div key={r.id} onClick={() => { if (newWalletIdSet.has(r.id)) markSeen.mutate({ kind: "wallet", refId: r.id }); }} className={`rounded-xl border bg-[var(--surface)] px-3 py-2.5 ${newWalletIdSet.has(r.id) ? "border-[var(--gold)] ring-2 ring-[var(--gold)]/60" : "border-[var(--border)]"}`}>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-extrabold ${isDep(r) ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{isDep(r) ? "⬇" : "⬆"}</span>
                            <strong className="text-sm text-[var(--text)]">{r.type === "deposit" ? t("w.typeDeposit") : r.type === "admin_credit" ? t("w.typeAdminCredit") : r.type === "admin_withdraw" ? t("wp.typeAdminWithdrawRow") : r.type === "order_payment" ? t("w.typeOrderPayment") : t("w.typeWithdraw")} · {fmtExact(r.amount)}</strong>
                            <StatusBadge status={r.status} />
                            {newWalletIdSet.has(r.id) && <NewBadge />}
                            <span className="ml-auto shrink-0 text-xs text-[var(--dim)]">{shortDate(r.createdAt)}</span>
                          </div>
                          <p className="mt-1 text-[13px] text-[var(--dim)]">
                            <span className="font-semibold text-[var(--text)]">{r.storeName ?? r.sellerName}</span>{r.storeName ? ` · ${r.sellerName}` : ""} · {r.method}{r.hasScreenshot ? ` · 📷 ${t("dep.shotAttached")}` : ""}
                            <WalletRefLines reference={r.reference} details={r.details} />
                          </p>
                          {r.hasScreenshot && <div className="mt-1.5"><DepositScreenshotView txId={r.id} adminId={user.id} /></div>}
                          {r.status === "paid" && <p className="mt-1 text-[13px] font-semibold text-[var(--success-text-soft)]">✓ {t("status.paid")}{r.paidAt ? ` · ${shortDate(r.paidAt)}` : ""}{r.paymentReference ? <WalletRefLines reference={r.paymentReference} /> : ""}</p>}
                          {r.status === "rejected" && r.note && <p className="mt-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[13px] font-semibold text-rose-700">{r.note}</p>}
                          {r.status === "pending" && r.type === "withdraw" && (r.pendingOrderCount ?? 0) > 0 && <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[13px] font-semibold text-amber-800">⚠ {r.pendingOrderCount} pending/shipped order{(r.pendingOrderCount ?? 0) > 1 ? "s" : ""} ({fmtExact(r.pendingOrderAmount ?? 0)}) — complete the order first, then withdraw.</p>}
                          {r.status === "pending" && r.type === "withdraw" && <div className="mt-2 flex flex-wrap gap-2"><button type="button" aria-label={`Pay and withdraw wallet request ${r.id}`} disabled={payWithdraw.isPending} onClick={(e) => { e.stopPropagation(); setPayTargetId(payTargetId === r.id ? null : r.id); setPayErr(null); setPayOk(null); setPayRef(""); }} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">💸 {t("wp.payBtn")}</button><button type="button" aria-label={`Reject wallet request ${r.id}`} disabled={reviewWallet.isPending} onClick={(e) => { e.stopPropagation(); setRejectTargetId(rejectTargetId === r.id ? null : r.id); setRejectReasonText((r.pendingOrderCount ?? 0) > 0 ? "You have a pending order. Please complete it before withdrawing." : ""); }} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✕ {t("adm.reject")}</button></div>}
                          {r.status === "pending" && r.type === "deposit" && <div className="mt-2 flex flex-wrap gap-2"><button type="button" aria-label={`Approve wallet request ${r.id}`} disabled={reviewWallet.isPending || editDepositAmount.isPending} onClick={(e) => { e.stopPropagation(); reviewWallet.mutate({ txId: r.id, decision: "approve" }); }} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✓ {t("adm.approve")}</button>{renderEditDeposit(r)}<button type="button" aria-label={`Reject wallet request ${r.id}`} disabled={reviewWallet.isPending} onClick={(e) => { e.stopPropagation(); setRejectTargetId(rejectTargetId === r.id ? null : r.id); setRejectReasonText(""); }} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">✕ {t("adm.reject")}</button></div>}
                          {rejectTargetId === r.id && r.status === "pending" && <div onClick={(e) => e.stopPropagation()} className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3"><p className="text-sm font-bold text-rose-800">Reject this {r.type === "withdraw" ? "withdrawal" : "deposit"} of {fmtExact(r.amount)}?</p><div className="mt-2 flex flex-wrap gap-2">{(r.type === "withdraw" ? ["You have a pending order. Please complete it before withdrawing.", "Withdrawal details do not match. Please check and submit again.", "Insufficient available balance for this withdrawal."] : ["Payment proof is not clear. Please upload a clear screenshot.", "The amount does not match the payment proof.", "Transaction details could not be verified. Please check and submit again."]).map((q) => <button key={q} type="button" onClick={() => setRejectReasonText(q)} className="rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700">{q}</button>)}</div><input value={rejectReasonText} onChange={(e) => setRejectReasonText(e.target.value)} placeholder="Reason for the seller (shown to them)" className="mt-2 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--text)]" aria-label="Rejection reason" /><div className="mt-2 flex gap-2"><button type="button" disabled={reviewWallet.isPending} onClick={() => reviewWallet.mutate({ txId: r.id, decision: "reject", reason: rejectReasonText.trim() || undefined })} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{reviewWallet.isPending ? "Rejecting…" : "Confirm Reject"}</button><button type="button" onClick={() => setRejectTargetId(null)} className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold text-[var(--text)]">Cancel</button></div></div>}
                          {payTargetId === r.id && r.status === "pending" && r.type === "withdraw" && <div onClick={(e) => e.stopPropagation()}><PayWithdrawPanel request={r} paymentRef={payRef} onPaymentRefChange={setPayRef} busy={payWithdraw.isPending} error={payErr} onConfirm={() => payWithdraw.mutate({ txId: r.id, paymentReference: payRef })} onCancel={() => { setPayTargetId(null); setPayErr(null); }} /></div>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>);
            })()}
          </div>)}

          {section === "support" && (<div>
            {/* Support Center sections — Live Chats / Tickets /
                Password Resets. Click a section, only that shows. */}
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-sm sm:p-4">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0b7a5e] text-xl text-white shadow-md">🎧</span>
              <h3 className="font-display text-lg font-extrabold text-[var(--text)]">{t("adm.supportCenter")}</h3>
              <div className="flex flex-wrap gap-1.5 sm:ml-auto" role="group" aria-label={t("adm.supportCenter")}>
                {([
                  { id: "live" as const, label: `${t("adm.liveChats")}`, badge: (chatThreads.data?.threads ?? []).filter((x) => x.awaitingReply).length },
                  { id: "tickets" as const, label: `🎫 ${t("adm.tickets")}`, badge: ov.tickets.filter((tk) => tk.status === "Open").length },
                  { id: "resets" as const, label: `🔑 ${t("adm.resetRequests")}`, badge: (resetRequests.data?.requests ?? []).filter((r) => r.status === "pending").length },
                ]).map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    aria-pressed={supportTab === tb.id}
                    onClick={() => setSupportTab(tb.id)}
                    className={`relative rounded-full px-4 py-2 text-sm font-bold transition ${supportTab === tb.id ? "bg-[#0b7a5e] text-white shadow-md" : "text-[var(--dim)] hover:bg-[#0b7a5e]/10 hover:text-[#0b7a5e]"}`}
                  >
                    {tb.label}
                    {tb.badge > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--alert)] px-1 text-[11px] font-extrabold text-[var(--alert-ink)] shadow">{tb.badge}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
            {supportTab === "resets" && renderResetRequests(null, "adm.resetRequests")}
            {supportTab === "live" && (<>
            {(() => {
              const allThreads = chatThreads.data?.threads ?? [];
              const awaitingCount = allThreads.filter((x) => x.awaitingReply).length;
              const q = chatSearch.trim().toLowerCase();
              const visibleThreads = allThreads.filter((th) =>
                (chatFilter === "all" || th.awaitingReply) &&
                (!q || th.customerName.toLowerCase().includes(q) || th.customerEmail.toLowerCase().includes(q) || th.lastMessage.toLowerCase().includes(q)),
              );
              const openThread = allThreads.find((th) => th.userId === openChatUser) ?? null;
              if (allThreads.length === 0) return <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noChats")}</p>;
              return (
                <div className="mt-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm lg:grid lg:grid-cols-[20rem_1fr]">
                  {/* Conversation list */}
                  <div className="border-b border-[var(--border)] lg:border-b-0 lg:border-r">
                    <div className="flex flex-col gap-2 border-b border-[var(--border)] p-3">
                      <input type="search" enterKeyHint="search" autoComplete="off" value={chatSearch} onChange={(e) => setChatSearch(e.target.value)} placeholder={t("adm.chatSearchPh")} className={inputCls + " rounded-full! px-4!"} aria-label={t("adm.chatSearchPh")} />
                      <div className="flex gap-2" role="group" aria-label={t("adm.liveChats")}>
                        <button type="button" aria-pressed={chatFilter === "all"} onClick={() => setChatFilter("all")} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${chatFilter === "all" ? "bg-[#0b7a5e] text-white shadow" : "bg-[var(--surface-alt)] text-[var(--dim)] hover:text-[var(--text)]"}`}>
                          {t("adm.chatAll")} ({allThreads.length})
                        </button>
                        <button type="button" aria-pressed={chatFilter === "awaiting"} onClick={() => setChatFilter("awaiting")} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${chatFilter === "awaiting" ? "bg-[#0b7a5e] text-white shadow" : "bg-[var(--surface-alt)] text-[var(--dim)] hover:text-[var(--text)]"}`}>
                          {t("adm.chatAwaiting")} ({awaitingCount})
                        </button>
                      </div>
                    </div>
                    <div className="flex max-h-80 flex-col overflow-y-auto lg:max-h-[32rem]">
                      {visibleThreads.length === 0 ? (
                        <p className="px-4 py-6 text-center text-sm text-[var(--dim)]">{t("adm.noChatMatch")}</p>
                      ) : visibleThreads.map((th) => (
                        <button
                          key={th.userId}
                          type="button"
                          aria-label={`Open chat with ${th.customerName}`}
                          aria-current={openChatUser === th.userId}
                          onClick={() => { setOpenChatUser(th.userId); setChatPendingAtt(null); setChatAttErr(null); setSupportChatDeleteUser(null); }}
                          className={`flex items-start gap-3 border-b border-[var(--border)] px-3.5 py-3 text-left transition last:border-b-0 ${openChatUser === th.userId ? "bg-[#0b7a5e]/10 shadow-[inset_3px_0_0_#0b7a5e]" : "hover:bg-[var(--surface-alt)]/60"}`}
                        >
                          <AvatarInitial name={th.customerName} tone="teal" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline gap-2">
                              <strong className="truncate text-sm text-[var(--text)]">{th.customerName}</strong>
                              <span className="ml-auto shrink-0 text-[11px] text-[var(--dim)]">{chatListTime(th.lastAt, t("sup.yesterday"))}</span>
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5">
                              <span className={`truncate text-[13px] ${th.awaitingReply ? "font-semibold text-[var(--text)]" : "text-[var(--dim)]"}`}>{th.lastMessage || "—"}</span>
                              {th.awaitingReply && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--alert)]" />}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                  {/* Open conversation */}
                  <div ref={threadPanelRef} className="flex min-w-0 scroll-mt-[calc(var(--header-h,3.5rem)+1rem)] flex-col">
                    {!openThread ? (
                      <div className="flex flex-1 flex-col items-center justify-center px-4 py-14 text-center">
                        <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#0b7a5e]/10 text-3xl">🎧</span>
                        <p className="mt-4 font-display text-base font-extrabold text-[var(--text)]">{t("adm.selectChat")}</p>
                        <p className="mt-1 max-w-xs text-sm leading-relaxed text-[var(--dim)]">{t("adm.selectChatSub")}</p>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
                          <AvatarInitial name={openThread.customerName} tone="teal" />
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-2 font-display text-sm font-bold text-[var(--text)]">
                              {openThread.customerName}
                              <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
                                {openThread.customerRole === "seller" ? t("adm.roleSeller") : t("adm.roleBuyer")}{openThread.customerStore ? ` · ${openThread.customerStore}` : ""}
                              </span>
                              {openThread.awaitingReply && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">{t("adm.awaiting")}</span>}
                            </p>
                            <p className="truncate text-xs text-[var(--dim)]">{openThread.customerEmail} · {openThread.messageCount}</p>
                          </div>
                          <button type="button" aria-label={`Delete chat conversation with ${openThread.customerName}`} onClick={() => setSupportChatDeleteUser(supportChatDeleteUser === openThread.userId ? null : openThread.userId)} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-[var(--danger-bg)]">{t("chat.deleteBtn")}</button>
                        </div>
                        {supportChatDeleteUser === openThread.userId && (
                          <div className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-rose-300 bg-[var(--danger-bg)] px-3 py-2">
                            <span className="text-xs font-bold text-[var(--danger-text)]">{t("chat.deleteQ")} {openThread.customerName}?</span>
                            <span className="w-full text-[11px] text-[var(--danger-text-800)]">{t("chat.deleteNote")}</span>
                            <button type="button" aria-label={`Confirm delete chat with ${openThread.customerName}`} disabled={deleteChatThread.isPending} onClick={() => deleteChatThread.mutate(openThread.userId)} className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50">{t("chat.confirmDelete")}</button>
                            <button type="button" aria-label="Cancel delete chat" onClick={() => setSupportChatDeleteUser(null)} className="text-xs font-semibold text-[var(--dim)]">{t("adm.cancel")}</button>
                          </div>
                        )}
                        <div ref={threadListRef} className="flex h-80 flex-col gap-2 overflow-y-auto bg-[var(--bg)] p-3 sm:p-4 lg:h-[26rem]" style={chatBgStyle}>
                          {openChat.isPending ? (
                            <p className="py-4 text-center text-sm text-[var(--dim)]">{t("common.loading")}</p>
                          ) : (
                            <ChatMessages messages={openChat.data?.messages ?? []} requesterId={user.id} ownSender="admin" ownLabel={t("sup.admin")} otherLabel={openThread.customerName} />
                          )}
                        </div>
                        <div className="border-t border-[var(--border)] px-3 py-2.5 sm:px-4">
                          <div className="mb-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">{t("adm.quickReplies")}:</span>
                            {[t("adm.qr1"), t("adm.qr2"), t("adm.qr3"), t("adm.qr4"), t("adm.qr5")].map((qr) => (
                              <button key={qr} type="button" onClick={() => { setChatDraft(qr); threadInputRef.current?.focus({ preventScroll: true }); }} className="max-w-full truncate rounded-full border border-[#0b7a5e]/30 bg-[#0b7a5e]/5 px-3 py-1 text-xs font-semibold text-[#0b7a5e] shadow-sm transition hover:bg-[#0b7a5e]/10">
                                {qr}
                              </button>
                            ))}
                          </div>
                          {chatAttErr && <p role="alert" className="mb-1.5 text-sm font-semibold text-rose-600">⚠ {chatAttErr}</p>}
                          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (chatDraft.trim() || chatPendingAtt) sendChat.mutate(); }}>
                            <ChatAttachPicker pickerId={`support-chat-attach-${openThread.userId}`} pending={chatPendingAtt} onPick={pickSupportAttachment} onClear={() => setChatPendingAtt(null)} />
                            <input ref={threadInputRef} value={chatDraft} onChange={(e) => setChatDraft(e.target.value)} placeholder={t("adm.replyPh")} className={inputCls + " h-11 min-w-0 flex-1 rounded-full! px-4! shadow-sm"} aria-label={`Reply to ${openThread.customerName}`} />
                            <button type="submit" aria-label={`Send reply to ${openThread.customerName}`} disabled={(!chatDraft.trim() && !chatPendingAtt) || sendChat.isPending} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0b7a5e] text-white shadow-md transition enabled:hover:bg-[#096a51] enabled:hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-40">
                              <SendIcon />
                            </button>
                          </form>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
            </>)}
            {supportTab === "tickets" && (<div className="mt-3">
            {ticketDeleteMsg && <p role="status" className="mt-2 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {ticketDeleteMsg}</p>}
            {ov.tickets.length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noTickets")}</p> : <div className="mt-2 grid gap-3 xl:grid-cols-2 xl:items-start">{ov.tickets.map((tk) => (<div key={tk.id} onClick={() => { if (newTicketIdSet.has(tk.id)) markSeen.mutate({ kind: "ticket", refId: tk.id }); }} className={`rounded-xl border bg-[var(--surface)] p-4 ${newTicketIdSet.has(tk.id) ? "border-[var(--gold)] ring-2 ring-[var(--gold)]/60" : "border-[var(--border)]"}`}><div className="flex flex-wrap items-center gap-2"><strong>{tk.subject}</strong><StatusBadge status={tk.status} />{newTicketIdSet.has(tk.id) && <NewBadge />}<span className="ml-auto text-xs text-[var(--dim)]">{tk.name} · {tk.email}</span></div><p className="mt-1 text-sm text-[var(--dim)]">{tk.message}</p>{tk.reply && <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm"><strong>{t("adm.replyWord")}</strong> {tk.reply}</p>}<div className="mt-2 flex gap-2"><input value={replyDraft[tk.id] ?? ""} onChange={(e) => setReplyDraft({ ...replyDraft, [tk.id]: e.target.value })} placeholder={t("adm.replyPh")} className={inputCls + " min-w-0 flex-1"} aria-label={`Reply to ticket ${tk.id}`} /><button type="button" aria-label={`Send reply to ticket ${tk.id}`} disabled={!(replyDraft[tk.id] ?? "").trim() || reply.isPending} onClick={() => reply.mutate(tk.id)} className={primaryBtn + " shrink-0"}>{t("adm.send")}</button></div>
            {ticketDeleteId === tk.id ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-rose-700">{t("adm.deleteTicketQ")} — “{tk.subject}” ({tk.name})</span>
                <button type="button" aria-label={`Confirm delete ticket ${tk.id}`} disabled={deleteTicket.isPending} onClick={() => deleteTicket.mutate(tk.id)} className="rounded-md bg-rose-600 px-2 py-1 text-xs font-bold text-white disabled:opacity-50">{t("adm.confirmDelete")}</button>
                <button type="button" aria-label={`Cancel delete ticket ${tk.id}`} onClick={() => setTicketDeleteId(null)} className="text-xs font-semibold text-[var(--dim)]">{t("adm.cancel")}</button>
              </div>
            ) : (
              <button type="button" aria-label={`Delete ticket ${tk.id}`} onClick={() => { setTicketDeleteId(tk.id); setTicketDeleteMsg(null); }} className="mt-2 text-xs font-bold text-rose-600">{t("adm.deleteTicket")}</button>
            )}
            </div>))}</div>}
            </div>)}
          </div>)}

          {section === "reviews" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("adm.sec.reviews")}</h3>
            <AdminReviewsSection adminId={user.id} />
          </div>)}

          {section === "plans" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("adm.sec.plans")}</h3>
            <AdminPlansSection adminId={user.id} />
          </div>)}

          {section === "theme" && (<div>
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("adm.sec.theme")}</h3>
            <div className="mt-3">{renderThemeDesign()}</div>
          </div>)}

          {section === "settings" && (<div>
            <h3 className="font-display text-lg font-bold text-[var(--text)]">{t("adm.settings")}</h3>
            <form className="mt-3 grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveSettings.mutate(); }}>
              <Field label={t("adm.storeName")}><input required value={sform.storeName} onChange={(e) => setSform({ ...sform, storeName: e.target.value })} className={inputCls} aria-label="Store name" /></Field>
              <Field label={t("adm.defaultProfit")}><input type="number" inputMode="numeric" min={0} max={200} value={sform.defaultProfitPercent} onChange={(e) => setSform({ ...sform, defaultProfitPercent: e.target.value })} className={inputCls} aria-label="Default profit percent" /></Field>
              <Field label={t("adm.waNumber")}><input value={sform.supportWhatsapp} onChange={(e) => setSform({ ...sform, supportWhatsapp: e.target.value })} placeholder="+92 3XX XXXXXXX / +91 98XXX XXXXX" className={inputCls} aria-label="Support WhatsApp number" /></Field>
              <Field label={t("adm.supportEmail")}><input value={sform.supportEmail} onChange={(e) => setSform({ ...sform, supportEmail: e.target.value })} placeholder="support@example.com" className={inputCls} aria-label="Support email" /></Field>
              <Field label={t("adm.telegram")}><input value={sform.supportTelegram} onChange={(e) => setSform({ ...sform, supportTelegram: e.target.value })} placeholder="Telegram username, e.g. sheinmart_support" className={inputCls} aria-label="Support Telegram username" /></Field>
              <Field label={t("adm.supportPhone")}><input value={sform.supportPhone} onChange={(e) => setSform({ ...sform, supportPhone: e.target.value })} placeholder="+92 3XX XXXXXXX" className={inputCls} aria-label="Support helpline phone" /></Field>
              <Field label={t("adm.operatingMarkets")}><input value={sform.operatingMarkets} onChange={(e) => setSform({ ...sform, operatingMarkets: e.target.value })} placeholder="e.g. Pakistan, India & Worldwide" className={inputCls} aria-label="Operating markets" /></Field>
              <div className="sm:col-span-2"><SwitchRow label={t("adm.contactSection")} checked={sform.contactSectionEnabled} onToggle={() => setSform({ ...sform, contactSectionEnabled: !sform.contactSectionEnabled })} switchLabel="Footer Contact section ON or OFF" /></div>
              <div className="sm:col-span-2"><button type="submit" disabled={saveSettings.isPending} className={primaryBtn}>{saveSettings.isSuccess ? t("adm.saved") : t("adm.saveSettings")}</button></div>
            </form>
            {/* Business identity (2026-11-28): legal business/owner name,
             address and registration/NTN. Shown on About / Terms / Privacy
             and the footer contact card only when filled in with real
             details; all start empty, nothing invented is ever shown. */}
            <form className="mt-4 grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveSettings.mutate(); }}>
              <h3 className="font-display text-base font-bold text-[var(--text)] sm:col-span-2">{t("adm.bizTitle")}</h3>
              <p className="-mt-1 text-xs leading-snug text-[var(--dim)] sm:col-span-2">{t("adm.bizHint")}</p>
              <Field label={t("adm.bizName")}><input value={sform.businessName} onChange={(e) => setSform({ ...sform, businessName: e.target.value })} placeholder="Full legal business or owner name" className={inputCls} aria-label="Legal business or owner name" /></Field>
              <Field label={t("adm.bizRegNo")}><input value={sform.businessRegNo} onChange={(e) => setSform({ ...sform, businessRegNo: e.target.value })} placeholder="e.g. NTN 1234567-8" className={inputCls} aria-label="Registration or NTN number" /></Field>
              <div className="sm:col-span-2"><Field label={t("adm.bizAddress")}><input value={sform.businessAddress} onChange={(e) => setSform({ ...sform, businessAddress: e.target.value })} placeholder="Street, area, city" className={inputCls} aria-label="Business address" /></Field></div>
              <div className="sm:col-span-2"><button type="submit" disabled={saveSettings.isPending} className={primaryBtn}>{saveSettings.isSuccess ? t("adm.saved") : t("adm.saveSettings")}</button></div>
            </form>
            <p className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-xs text-[var(--dim)]">{t("adm.platformLinks")} · {t("links.note")}</p>
            {/* Settings -> Deposit Settings: USDT deposit address + network
             + Local Deposit Note + the Deposit Account ON/OFF switch.
             Everything saved here is what the seller Wallet → Deposit
             page reads; the preview below renders the same card sellers
             see, from the values currently in the form. */}
            <div className="mt-6 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">💠 {t("dep.adminTitle")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("dep.adminSub")}</p>
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2.5">
                <span className="text-sm font-bold text-[var(--text)]">{t("dep.account")}:</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${(settings?.depositsEnabled ?? true) ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"}`}>{(settings?.depositsEnabled ?? true) ? t("dep.on") : t("dep.offLabel")}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings?.depositsEnabled ?? true}
                  aria-label="Deposit Account ON or OFF"
                  disabled={toggleDeposits.isPending}
                  onClick={() => toggleDeposits.mutate(!(settings?.depositsEnabled ?? true))}
                  className={`relative ml-auto h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-50 ${(settings?.depositsEnabled ?? true) ? "bg-emerald-600" : "bg-[var(--dim)]"}`}
                >
                  <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${(settings?.depositsEnabled ?? true) ? "left-7" : "left-1"}`} />
                </button>
              </div>
              <form className="mt-4 flex flex-col gap-3" noValidate onSubmit={(e) => { e.preventDefault(); setDepTouched(true); setDepServerErr(null); setDepOk(null); if (depErrors().length > 0) return; saveDepositSettings.mutate(); }}>
                {depTouched && depErrors().length > 0 && <ValidationSummary sectionLabel={t("dep.adminTitle")} items={depErrors().map((e) => ({ label: e.label, msg: e.msg }))} />}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("dep.addressField")}>
                    <input value={depForm.usdtDepositAddress} onChange={(e) => setDepForm({ ...depForm, usdtDepositAddress: e.target.value })} placeholder="0x…" className={errInputCls(!!(depTouched && depErrors().find((x) => x.key === "usdtDepositAddress")))} aria-label="USDT Deposit Address" />
                    <FieldError msg={depTouched ? depErrors().find((x) => x.key === "usdtDepositAddress")?.msg : undefined} />
                  </Field>
                  <Field label={t("dep.networkField")}>
                    <input value={depForm.depositNetwork} onChange={(e) => setDepForm({ ...depForm, depositNetwork: e.target.value })} placeholder="BEP20 (BNB Smart Chain)" className={errInputCls(!!(depTouched && depErrors().find((x) => x.key === "depositNetwork")))} aria-label="Deposit network" />
                    <FieldError msg={depTouched ? depErrors().find((x) => x.key === "depositNetwork")?.msg : undefined} />
                  </Field>
                </div>
                <Field label={t("dep.localNoteField")}>
                  <textarea value={depForm.localDepositNote} onChange={(e) => setDepForm({ ...depForm, localDepositNote: e.target.value })} rows={3} maxLength={1000} className={inputCls} aria-label="Local Deposit Note" />
                  <span className="mt-1 block text-xs leading-snug text-[var(--dim)]">{t("dep.localNoteHint")}</span>
                </Field>
                {depFormatWarning(depForm.usdtDepositAddress, depForm.depositNetwork) && <p role="status" className="rounded-lg bg-[var(--amber-bg)] px-3 py-2 text-sm font-semibold text-[var(--text)]">⚠ {depFormatWarning(depForm.usdtDepositAddress, depForm.depositNetwork)}</p>}
                {depServerErr && <p role="alert" className="text-sm font-semibold text-rose-600">⚠ {depServerErr}</p>}
                {depOk && <p role="status" className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {depOk}</p>}
                <div><button type="submit" disabled={saveDepositSettings.isPending} className={primaryBtn}>{t("dep.save")}</button></div>
              </form>
              <h4 className="mt-5 font-display font-bold text-[var(--text)]">{t("dep.preview")}</h4>
              <div className="mt-2 flex flex-col gap-3">
                <DepositAddressCard address={depForm.usdtDepositAddress} network={depForm.depositNetwork} />
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <p className="text-sm font-medium text-[var(--text)]">{depForm.localDepositNote.trim() ? depForm.localDepositNote : t("dep.local")}</p>
                  <span className={ghostBtn + " mt-2 inline-block px-3 py-2 text-[13px]"}>{t("dep.contact")}</span>
                </div>
              </div>
            </div>
            {/* Settings -> Language & Prices: per-language and
             per-currency ON/OFF switches. Visitor pickers (header + ☰
             drawer) show only what is ON; a switched-off selection
             falls back automatically (language → English, currency →
             INR or the first currency still ON). English is always ON,
             and the last currency still ON cannot be switched off. */}
            <div className="mt-6 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">🌐 {t("lp.title")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("lp.sub")}</p>
              <h4 className="mt-4 font-display font-bold text-[var(--text)]">{t("lp.languages")}</h4>
              <div className="mt-2 flex flex-col gap-2">
                <SwitchRow label={t("lp.english")} note={t("lp.alwaysOnNote")} checked disabled disabledNote={t("lp.alwaysOn")} switchLabel="English language (always ON)" />
                <SwitchRow label={t("lp.hindi")} checked={lpForm.langHindiEnabled} onToggle={() => { setLpForm({ ...lpForm, langHindiEnabled: !lpForm.langHindiEnabled }); setLpOk(null); }} switchLabel="Hindi language ON or OFF" />
                <SwitchRow label={t("lp.arabic")} checked={lpForm.langArabicEnabled} onToggle={() => { setLpForm({ ...lpForm, langArabicEnabled: !lpForm.langArabicEnabled }); setLpOk(null); }} switchLabel="Arabic language ON or OFF" />
              </div>
              <h4 className="mt-5 font-display font-bold text-[var(--text)]">{t("lp.currencies")}</h4>
              <div className="mt-2 flex flex-col gap-2">
                {(() => {
                  const onCount = [lpForm.currencyInrEnabled, lpForm.currencyUsdEnabled, lpForm.currencyUsdtEnabled].filter(Boolean).length;
                  return (
                    <>
                      <SwitchRow label={t("lp.inr")} checked={lpForm.currencyInrEnabled} disabled={lpForm.currencyInrEnabled && onCount === 1} disabledNote={lpForm.currencyInrEnabled && onCount === 1 ? t("lp.lastCurrency") : undefined} onToggle={() => { setLpForm({ ...lpForm, currencyInrEnabled: !lpForm.currencyInrEnabled }); setLpOk(null); }} switchLabel="INR prices ON or OFF" />
                      <SwitchRow label={t("lp.usd")} checked={lpForm.currencyUsdEnabled} disabled={lpForm.currencyUsdEnabled && onCount === 1} disabledNote={lpForm.currencyUsdEnabled && onCount === 1 ? t("lp.lastCurrency") : undefined} onToggle={() => { setLpForm({ ...lpForm, currencyUsdEnabled: !lpForm.currencyUsdEnabled }); setLpOk(null); }} switchLabel="USD prices ON or OFF" />
                      <SwitchRow label={t("lp.usdt")} note={t("lp.usdtNote")} checked={lpForm.currencyUsdtEnabled} disabled={lpForm.currencyUsdtEnabled && onCount === 1} disabledNote={lpForm.currencyUsdtEnabled && onCount === 1 ? t("lp.lastCurrency") : undefined} onToggle={() => { setLpForm({ ...lpForm, currencyUsdtEnabled: !lpForm.currencyUsdtEnabled }); setLpOk(null); }} switchLabel="USDT prices ON or OFF" />
                    </>
                  );
                })()}
              </div>
              {lpServerErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {lpServerErr}</p>}
              {lpOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {lpOk}</p>}
              <div className="mt-3"><button type="button" disabled={saveLangPrices.isPending} onClick={() => { setLpServerErr(null); setLpOk(null); saveLangPrices.mutate(); }} className={primaryBtn}>{t("lp.save")}</button></div>
            </div>
            {/* Settings -> Payment Methods: per-method ON/OFF switches
             for UPI, Bank Account and USDT. An OFF method is hidden
             from the seller deposit/withdraw pickers (and refused
             server-side); USDT OFF also hides the Deposit Address
             card/QR. Existing requests and balances are untouched. */}
            <div className="mt-6 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">{t("pm.title")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("pm.sub")}</p>
              <div className="mt-3 flex flex-col gap-2">
                <SwitchRow label={t("pm.upi")} checked={pmForm.upiEnabled} onToggle={() => { setPmForm({ ...pmForm, upiEnabled: !pmForm.upiEnabled }); setPmOk(null); }} switchLabel="UPI payment method ON or OFF" />
                <SwitchRow label={t("pm.bank")} checked={pmForm.bankEnabled} onToggle={() => { setPmForm({ ...pmForm, bankEnabled: !pmForm.bankEnabled }); setPmOk(null); }} switchLabel="Bank Account payment method ON or OFF" />
                <SwitchRow label={t("pm.usdt")} note={t("pm.usdtNote")} checked={pmForm.usdtEnabled} onToggle={() => { setPmForm({ ...pmForm, usdtEnabled: !pmForm.usdtEnabled }); setPmOk(null); }} switchLabel="USDT payment method ON or OFF" />
              </div>
              {pmServerErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {pmServerErr}</p>}
              {pmOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {pmOk}</p>}
              <div className="mt-3"><button type="button" disabled={savePaymentMethods.isPending} onClick={() => { setPmServerErr(null); setPmOk(null); savePaymentMethods.mutate(); }} className={primaryBtn}>{t("pm.save")}</button></div>
            </div>
            {/* Settings -> Backup & restore: full-store JSON export
             (download) + import on a fresh, empty database. Restore
             refuses on a non-empty database, so a double import cannot
             duplicate anything. After a restore, sign in again with the
             original admin account — sessions are not in the backup. */}
            <div className="mt-6 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">💾 {t("bk.title")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("bk.sub")}</p>
              <p className="mt-1 text-sm font-semibold text-[var(--text)]">{t("bk.note")}</p>
              <div className="mt-3">
                <button type="button" disabled={exportBackup.isPending} onClick={() => { setBkErr(null); setBkMsg(null); exportBackup.mutate(); }} className={primaryBtn}>{exportBackup.isPending ? t("bk.downloading") : `⬇️ ${t("bk.download")}`}</button>
              </div>
              <div className="mt-4 flex flex-col gap-2">
                <label className="text-sm font-bold text-[var(--text)]" htmlFor="bk-file">{t("bk.chooseFile")}</label>
                <input id="bk-file" type="file" accept=".json,application/json" onChange={(e) => { setBkFile(e.target.files?.[0] ?? null); setBkErr(null); setBkMsg(null); }} className={inputCls} aria-label={t("bk.chooseFile")} />
                <div><button type="button" disabled={importBackup.isPending} onClick={() => { void runRestore(); }} className={primaryBtn}>{importBackup.isPending ? t("bk.restoring") : `⬆️ ${t("bk.restore")}`}</button></div>
              </div>
              {bkMsg && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {bkMsg}</p>}
              {bkErr && <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">⚠ {bkErr}</p>}
            </div>
            {/* Settings -> Admin Accounts: plain list (name + Gmail + date
             only, never any password), change own Gmail, change own
             password, add another admin. Extra reset/remove controls
             appear only when the signed-in account may manage others —
             with no special heading or label naming that role. */}
            <div className="mt-6 rounded-2xl border-2 border-[var(--gold)]/60 bg-[var(--surface)] p-4">
              <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-[var(--text)]">⚙️ {t("adm.adminAccounts")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{t("adm.adminAccountsSub")}</p>
              {removeOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {removeOk}</p>}
              {resetOk && <p role="status" className="mt-3 rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {resetOk}</p>}
              <h4 className="mt-4 font-display font-bold text-[var(--text)]">{t("adm.adminList")} ({(adminAccounts.data?.admins ?? []).length})</h4>
              {(adminAccounts.data?.admins ?? []).length === 0 ? <p className="mt-2 text-sm text-[var(--dim)]">{t("adm.noAdmins")}</p> : (
                <div className="mt-2 flex flex-col gap-2">
                  {(adminAccounts.data?.admins ?? []).map((a) => {
                    const isSelf = a.id === user.id;
                    const canManage = (adminAccounts.data?.viewerCanManageOthers ?? false) && !isSelf && !a.isProtected;
                    const rdraft = resetTargetId === a.id ? resetForm : { newPassword: "", confirmPassword: "", actorPassword: "" };
                    return (
                      <div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-[var(--text)]">{a.name}</strong>
                          <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-semibold">{t("adm.adminRole")}</span>
                          {isSelf && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-bold text-[var(--accent-ink)]">{t("adm.youBadge")}</span>}
                          <span className="ml-auto text-xs text-[var(--dim)]">{t("adm.joined")}: {new Date(a.createdAt).toLocaleDateString()}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--dim)]">{a.email ?? ""}{a.createdByEmail ? ` · ${t("adm.createdBy")}: ${a.createdByEmail}` : ""}</p>
                        {canManage && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" aria-label={`Reset password for admin ${a.email ?? a.name}`} onClick={() => { setResetTargetId(resetTargetId === a.id ? null : a.id); setResetForm({ newPassword: "", confirmPassword: "", actorPassword: "" }); setResetTouched(false); setResetServerErr(null); setResetOk(null); }} className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("adm.resetPwFor")}</button>
                            <button type="button" aria-label={`Remove admin ${a.email ?? a.name}`} onClick={() => { setRemoveTarget({ id: a.id, name: a.name, email: a.email ?? "" }); setRemovePassword(""); setRemoveTouched(false); setRemoveServerErr(null); setRemoveOk(null); }} className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-bold text-rose-600">{t("adm.removeAdminBtn")}</button>
                          </div>
                        )}
                        {canManage && resetTargetId === a.id && (
                          <form className="mt-3 grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 sm:grid-cols-3" noValidate onSubmit={(e) => { e.preventDefault(); setResetTouched(true); setResetServerErr(null); if (resetErrors().length > 0) return; resetAdminPw.mutate(); }}>
                            <p className="text-xs text-[var(--dim)] sm:col-span-3">{t("adm.resetPwSub")} — {a.email ?? a.name}</p>
                            {resetTouched && resetErrors().length > 0 && <div className="sm:col-span-3"><ValidationSummary sectionLabel={t("adm.resetPwFor")} items={resetErrors().map((e) => ({ label: e.label, msg: e.msg }))} /></div>}
                            <Field label={t("adm.newPassword")}><input type="password" autoComplete="new-password" value={rdraft.newPassword} onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })} className={errInputCls(!!(resetTouched && resetErrors().find((x) => x.key === "newPassword")))} aria-label={`New password for admin ${a.email ?? a.name}`} /><FieldError msg={resetTouched ? resetErrors().find((x) => x.key === "newPassword")?.msg : undefined} /></Field>
                            <Field label={t("adm.confirmPassword")}><input type="password" autoComplete="new-password" value={rdraft.confirmPassword} onChange={(e) => setResetForm({ ...resetForm, confirmPassword: e.target.value })} className={errInputCls(!!(resetTouched && resetErrors().find((x) => x.key === "confirmPassword")))} aria-label="Confirm new password for this admin" /><FieldError msg={resetTouched ? resetErrors().find((x) => x.key === "confirmPassword")?.msg : undefined} /></Field>
                            <Field label={t("adm.yourPwAuthorize")}><input type="password" autoComplete="current-password" value={rdraft.actorPassword} onChange={(e) => setResetForm({ ...resetForm, actorPassword: e.target.value })} className={errInputCls(!!(resetTouched && resetErrors().find((x) => x.key === "actorPassword")))} aria-label="Your current password to authorize the reset" /><FieldError msg={resetTouched ? resetErrors().find((x) => x.key === "actorPassword")?.msg : undefined} /></Field>
                            {resetServerErr && <p role="alert" className="text-sm font-semibold text-rose-600 sm:col-span-3">⚠ {resetServerErr}</p>}
                            <div className="flex gap-2 sm:col-span-3"><button type="submit" disabled={resetAdminPw.isPending} className={primaryBtn + " px-3 py-2 text-xs"}>{t("adm.resetPwBtn")}</button><button type="button" onClick={() => setResetTargetId(null)} className={ghostBtn + " px-3 py-2 text-xs"}>{t("adm.cancel")}</button></div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-5 grid gap-4 lg:grid-cols-2">
                <form className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4" noValidate onSubmit={(e) => { e.preventDefault(); setGmailTouched(true); setGmailServerErr(null); if (gmailErrors().length > 0) return; changeGmail.mutate(); }}>
                  <div><h4 className="font-display font-bold text-[var(--text)]">✉️ {t("adm.changeGmail")}</h4><p className="mt-0.5 text-xs text-[var(--dim)]">{t("adm.changeGmailSub")}</p></div>
                  {gmailTouched && gmailErrors().length > 0 && <ValidationSummary sectionLabel={t("adm.changeGmail")} items={gmailErrors().map((e) => ({ label: e.label, msg: e.msg }))} />}
                  <Field label={t("adm.currentGmail")}><input value={user.email ?? ""} readOnly className={inputCls + " opacity-70"} aria-label="Your current Gmail" /></Field>
                  <Field label={t("adm.newGmail")}><input type="email" value={gmailForm.newEmail} onChange={(e) => setGmailForm({ ...gmailForm, newEmail: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!(gmailTouched && gmailErrors().find((x) => x.key === "newEmail")))} aria-label="New Gmail" /><FieldError msg={gmailTouched ? gmailErrors().find((x) => x.key === "newEmail")?.msg : undefined} /></Field>
                  <Field label={t("adm.currentPassword")}><input type="password" autoComplete="current-password" value={gmailForm.currentPassword} onChange={(e) => setGmailForm({ ...gmailForm, currentPassword: e.target.value })} className={errInputCls(!!(gmailTouched && gmailErrors().find((x) => x.key === "currentPassword")))} aria-label="Your current password to change Gmail" /><FieldError msg={gmailTouched ? gmailErrors().find((x) => x.key === "currentPassword")?.msg : undefined} /></Field>
                  {gmailServerErr && <p role="alert" className="text-sm font-semibold text-rose-600">⚠ {gmailServerErr}</p>}
                  {gmailOk && <p role="status" className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {gmailOk}</p>}
                  <button type="submit" disabled={changeGmail.isPending} className={primaryBtn + " self-start"}>{t("adm.changeGmailBtn")}</button>
                </form>

                <form className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4" noValidate onSubmit={(e) => { e.preventDefault(); setPwTouched(true); setPwServerErr(null); if (pwErrors().length > 0) return; changePw.mutate(); }}>
                  <div><h4 className="font-display font-bold text-[var(--text)]">{t("adm.changePassword")}</h4><p className="mt-0.5 text-xs text-[var(--dim)]">{t("adm.changePasswordSub")}</p></div>
                  {pwTouched && pwErrors().length > 0 && <ValidationSummary sectionLabel={t("adm.changePassword")} items={pwErrors().map((e) => ({ label: e.label, msg: e.msg }))} />}
                  <Field label={t("adm.currentPassword")}><input type="password" autoComplete="current-password" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} className={errInputCls(!!(pwTouched && pwErrors().find((x) => x.key === "currentPassword")))} aria-label="Your current password" /><FieldError msg={pwTouched ? pwErrors().find((x) => x.key === "currentPassword")?.msg : undefined} /></Field>
                  <Field label={t("adm.newPassword")}><input type="password" autoComplete="new-password" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} className={errInputCls(!!(pwTouched && pwErrors().find((x) => x.key === "newPassword")))} aria-label="Your new password" /><FieldError msg={pwTouched ? pwErrors().find((x) => x.key === "newPassword")?.msg : undefined} /></Field>
                  <Field label={t("adm.confirmPassword")}><input type="password" autoComplete="new-password" value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} className={errInputCls(!!(pwTouched && pwErrors().find((x) => x.key === "confirmPassword")))} aria-label="Confirm your new password" /><FieldError msg={pwTouched ? pwErrors().find((x) => x.key === "confirmPassword")?.msg : undefined} /></Field>
                  {pwServerErr && <p role="alert" className="text-sm font-semibold text-rose-600">⚠ {pwServerErr}</p>}
                  {pwOk && <p role="status" className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {pwOk}</p>}
                  <button type="submit" disabled={changePw.isPending} className={primaryBtn + " self-start"}>{t("adm.changePasswordBtn")}</button>
                </form>
              </div>

              <form className="mt-4 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4" noValidate onSubmit={(e) => { e.preventDefault(); setAddAdminTouched(true); setAddAdminServerErr(null); if (addAdminErrors().length > 0) return; createExtraAdmin.mutate(); }}>
                <div><h4 className="font-display font-bold text-[var(--text)]">➕ {t("adm.addAdmin")}</h4><p className="mt-0.5 text-xs text-[var(--dim)]">{t("adm.addAdminSub")}</p></div>
                {addAdminTouched && addAdminErrors().length > 0 && <ValidationSummary sectionLabel={t("adm.addAdmin")} items={addAdminErrors().map((e) => ({ label: e.label, msg: e.msg }))} />}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("adm.newAdminName")}><input value={addAdminForm.name} onChange={(e) => setAddAdminForm({ ...addAdminForm, name: e.target.value })} className={errInputCls(!!(addAdminTouched && addAdminErrors().find((x) => x.key === "name")))} aria-label="New admin name" /><FieldError msg={addAdminTouched ? addAdminErrors().find((x) => x.key === "name")?.msg : undefined} /></Field>
                  <Field label={t("adm.newAdminGmail")}><input type="email" value={addAdminForm.email} onChange={(e) => setAddAdminForm({ ...addAdminForm, email: e.target.value })} placeholder="name@gmail.com" className={errInputCls(!!(addAdminTouched && addAdminErrors().find((x) => x.key === "email")))} aria-label="New admin Gmail" /><FieldError msg={addAdminTouched ? addAdminErrors().find((x) => x.key === "email")?.msg : undefined} /></Field>
                  <Field label={t("adm.newAdminPassword")}><input type="password" autoComplete="new-password" value={addAdminForm.password} onChange={(e) => setAddAdminForm({ ...addAdminForm, password: e.target.value })} className={errInputCls(!!(addAdminTouched && addAdminErrors().find((x) => x.key === "password")))} aria-label="New admin password" /><FieldError msg={addAdminTouched ? addAdminErrors().find((x) => x.key === "password")?.msg : undefined} /></Field>
                  <Field label={t("adm.confirmAdminPassword")}><input type="password" autoComplete="new-password" value={addAdminForm.confirmPassword} onChange={(e) => setAddAdminForm({ ...addAdminForm, confirmPassword: e.target.value })} className={errInputCls(!!(addAdminTouched && addAdminErrors().find((x) => x.key === "confirmPassword")))} aria-label="Confirm new admin password" /><FieldError msg={addAdminTouched ? addAdminErrors().find((x) => x.key === "confirmPassword")?.msg : undefined} /></Field>
                  <Field label={t("adm.creatorPassword")}><input type="password" autoComplete="current-password" value={addAdminForm.creatorPassword} onChange={(e) => setAddAdminForm({ ...addAdminForm, creatorPassword: e.target.value })} className={errInputCls(!!(addAdminTouched && addAdminErrors().find((x) => x.key === "creatorPassword")))} aria-label="Your current password to create the admin" /><FieldError msg={addAdminTouched ? addAdminErrors().find((x) => x.key === "creatorPassword")?.msg : undefined} /></Field>
                </div>
                {addAdminServerErr && <p role="alert" className="text-sm font-semibold text-rose-600">⚠ {addAdminServerErr}</p>}
                {addAdminOk && <p role="status" className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">✓ {addAdminOk}</p>}
                <button type="submit" disabled={createExtraAdmin.isPending} className={primaryBtn + " self-start"}>{t("adm.addAdminBtn")}</button>
              </form>
            </div>
          </div>)}
        </div>
      </div>

      {viewer && (<div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-3" role="dialog" aria-modal="true" aria-label={viewer.label}>
        <div className="my-6 w-full max-w-3xl rounded-2xl bg-[var(--surface)] p-4 shadow-2xl">
          <div className="flex items-center gap-2"><strong className="flex-1 font-display text-[var(--text)]">{viewer.label}</strong>
            {viewerSignedUrl && <a href={viewerSignedUrl} download={viewerDoc.data.fileName ?? viewer.label} target="_blank" rel="noreferrer" className={ghostBtn + " px-3 py-1.5 text-xs"}>{t("adm.download")}</a>}
            <button type="button" aria-label={t("menu.close")} onClick={() => setViewer(null)} className="rounded-lg border border-[var(--border)] px-2.5 py-1.5">✕</button></div>
          <p className="mt-1 text-xs text-[var(--dim)]">{viewerDoc.data?.fileName ?? ""}{viewerDoc.data?.contentType ? ` · ${viewerDoc.data.contentType}` : ""}{viewerDoc.data?.size ? ` · ${formatBytes(viewerDoc.data.size)}` : ""}</p>
          <div className="mt-3">
            {viewerDoc.isPending && <p className="py-8 text-center text-[var(--dim)]">{t("common.loading")}</p>}
            {viewerDoc.data && !viewerDoc.data.hasFile && <p className="py-8 text-center text-sm text-[var(--dim)]">{t("adm.docOldNote")}</p>}
            {viewerDoc.data?.hasFile && viewerSignedUrl && viewerDoc.data.contentType === "application/pdf" && (<PdfViewer src={viewerSignedUrl} ariaLabel={viewer.label} labels={{ loading: t("common.loading"), loadError: "This PDF couldn’t be loaded.", pageError: "This PDF page couldn’t be rendered.", previousPage: "Previous", nextPage: "Next", pageIndicator: (pg, tot) => `Page ${pg} of ${tot}`, navigationAriaLabel: `${viewer.label} pages`, pageAriaLabel: (pg) => `${viewer.label}, page ${pg}` }} />)}
            {viewerDoc.data?.hasFile && viewerSignedUrl && (viewerDoc.data.contentType ?? "").startsWith("image/") && <img src={viewerSignedUrl} alt={viewer.label} className="max-h-[70vh] w-full rounded-lg object-contain" />}
            {viewerDoc.data?.hasFile && viewerSignedUrl && viewerDoc.data.contentType !== "application/pdf" && !(viewerDoc.data.contentType ?? "").startsWith("image/") && <p className="py-8 text-center text-sm font-semibold">{t("adm.unsupportedFile")}</p>}
          </div>
        </div>
      </div>)}

      {removeTarget && (<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={t("adm.removeAdminTitle")}>
        <div className="w-full max-w-md rounded-2xl border-2 border-rose-400 bg-[var(--surface)] p-5 shadow-2xl">
          <h3 className="font-display text-lg font-bold text-rose-600">⚠ {t("adm.removeAdminTitle")}</h3>
          <p className="mt-2 text-sm font-bold text-[var(--text)]">{removeTarget.name}</p>
          <p className="text-sm text-[var(--dim)]">{removeTarget.email}</p>
          <p className="mt-3 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]">{t("adm.removeAdminWhat")}</p>
          <div className="mt-3">
            <Field label={t("adm.yourPwAuthorize")}><input type="password" autoComplete="current-password" value={removePassword} onChange={(e) => setRemovePassword(e.target.value)} className={errInputCls(!!(removeTouched && !removePassword))} aria-label="Your current password to remove this admin" /><FieldError msg={removeTouched && !removePassword ? t("adm.val.actorPwMissing") : undefined} /></Field>
          </div>
          {removeServerErr && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {removeServerErr}</p>}
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" aria-label={t("adm.removeAdminConfirm")} disabled={removeAdmin.isPending} onClick={() => { setRemoveTouched(true); if (!removePassword) return; removeAdmin.mutate(); }} className="rounded-lg bg-rose-600 px-4 py-2.5 font-display text-sm font-bold text-white disabled:opacity-50">{t("adm.removeAdminConfirm")}</button>
            <button type="button" aria-label={t("del.cancel")} onClick={() => setRemoveTarget(null)} className={ghostBtn}>{t("del.cancel")}</button>
          </div>
        </div>
      </div>)}

      {freezeMsg && !freezeConfirm && (
        <div role="status" className={`fixed inset-x-3 bottom-3 z-[70] mx-auto max-w-md rounded-xl px-4 py-3 text-sm font-bold shadow-2xl ${freezeMsg.ok ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"}`}>{freezeMsg.text}</div>
      )}
      {freezeConfirm && (<div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !freezeAction.isPending && setFreezeConfirm(null)}>
        <div role="alertdialog" aria-modal="true" aria-label={freezeConfirm.mode === "freeze" ? t("freeze.confirmFreeze") : freezeConfirm.mode === "unfreeze" ? t("freeze.confirmUnfreeze") : freezeConfirm.mode === "timer" ? t("freeze.confirmTimer") : t("freeze.confirmCancelTimer")} className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <p className="font-display text-base font-extrabold text-[var(--text)]">{freezeConfirm.mode === "freeze" ? t("freeze.confirmFreeze") : freezeConfirm.mode === "unfreeze" ? t("freeze.confirmUnfreeze") : freezeConfirm.mode === "timer" ? t("freeze.confirmTimer") : t("freeze.confirmCancelTimer")}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{freezeConfirm.storeName ? `${freezeConfirm.storeName} · ` : ""}{freezeConfirm.name}</p>
          {(freezeConfirm.mode === "freeze" || freezeConfirm.mode === "timer") && <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">{freezeConfirm.mode === "freeze" ? t("freeze.what") : t("freeze.timerWhat")}</p>}
          {freezeConfirm.mode === "timer" && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm font-bold text-[var(--text)]">{t("freeze.hours")}
                <input type="number" inputMode="decimal" min={0.25} step="any" value={freezeConfirm.hours} onChange={(e) => setFreezeConfirm({ ...freezeConfirm, hours: e.target.value })} className="w-28 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-normal text-[var(--text)]" aria-label={t("freeze.hours")} />
              </label>
              {[1, 3, 6, 12, 24, 48].map((h) => <button key={h} type="button" onClick={() => setFreezeConfirm({ ...freezeConfirm, hours: String(h) })} className={`rounded-full px-3 py-1.5 text-xs font-bold ${freezeConfirm.hours === String(h) ? "bg-rose-600 text-white" : "border border-[var(--border)] text-[var(--text)]"}`}>{h}h</button>)}
            </div>
          )}
          {(freezeConfirm.mode === "freeze" || freezeConfirm.mode === "timer") && (
            <label className="mt-3 flex flex-col gap-1 text-sm font-bold text-[var(--text)]">{t("freeze.reason")}
              <input value={freezeConfirm.reason} onChange={(e) => setFreezeConfirm({ ...freezeConfirm, reason: e.target.value })} placeholder={t("freeze.reasonPh")} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-normal text-[var(--text)]" aria-label={t("freeze.reason")} />
            </label>
          )}
          {freezeMsg && !freezeMsg.ok && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {freezeMsg.text}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={freezeAction.isPending} onClick={() => { setFreezeMsg(null); freezeAction.mutate(freezeConfirm); }} className={`${freezeConfirm.mode === "unfreeze" || freezeConfirm.mode === "cancelTimer" ? "bg-emerald-600" : freezeConfirm.mode === "freeze" ? "bg-sky-700" : "bg-rose-600"} rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50`}>{freezeAction.isPending ? t("qs.sending") : freezeConfirm.mode === "freeze" ? t("freeze.btn") : freezeConfirm.mode === "unfreeze" ? t("freeze.unfreezeBtn") : freezeConfirm.mode === "timer" ? t("freeze.timerBtn") : t("freeze.cancelTimerBtn")}</button>
            <button type="button" disabled={freezeAction.isPending} onClick={() => setFreezeConfirm(null)} className={ghostBtn + " px-4 py-2.5 text-sm"}>{t("adm.cancel")}</button>
          </div>
        </div>
      </div>)}

      {reviewConfirm && (<div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => !(review.isPending || reviewDetail.isPending) && setReviewConfirm(null)}>
        <div role="alertdialog" aria-modal="true" aria-label={reviewConfirm.decision === "approved" ? t("adm.confirmApprove") : t("adm.confirmReject")} className="w-full max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <p className="font-display text-base font-extrabold text-[var(--text)]">{reviewConfirm.decision === "approved" ? t("adm.confirmApprove") : t("adm.confirmReject")}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{reviewConfirm.storeName ? `${reviewConfirm.storeName} · ` : ""}{reviewConfirm.name}</p>
          {reviewConfirm.decision === "rejected" && reviewConfirm.reason && <p className="mt-2 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]">{reviewConfirm.reason}</p>}
          {((reviewConfirm.detail ? reviewDetail.error : review.error) as Error | null) && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">⚠ {String(((reviewConfirm.detail ? reviewDetail.error : review.error) as Error).message ?? (reviewConfirm.detail ? reviewDetail.error : review.error))}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={review.isPending || reviewDetail.isPending} onClick={() => { const c = reviewConfirm; if (c.detail) reviewDetail.mutate({ sellerId: c.sellerId, decision: c.decision, reason: c.reason }); else review.mutate({ sellerId: c.sellerId, decision: c.decision }); }} className={(reviewConfirm.decision === "approved" ? "bg-emerald-600" : "bg-rose-600") + " rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50"}>{(review.isPending || reviewDetail.isPending) ? t("qs.sending") : reviewConfirm.decision === "approved" ? `✓ ${t("adm.approve")}` : `✕ ${t("adm.reject")}`}</button>
            <button type="button" disabled={review.isPending || reviewDetail.isPending} onClick={() => setReviewConfirm(null)} className={ghostBtn + " px-4 py-2 text-sm"}>{t("adm.cancel")}</button>
          </div>
        </div>
      </div>)}

      {deleteTarget && (<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={deleteTarget.role === "seller" ? t("del.titleSeller") : t("del.titleBuyer")}>
        <div className="w-full max-w-md rounded-2xl border-2 border-rose-400 bg-[var(--surface)] p-5 shadow-2xl">
          <h3 className="font-display text-lg font-bold text-rose-600">⚠ {deleteTarget.role === "seller" ? t("del.titleSeller") : t("del.titleBuyer")}</h3>
          <p className="mt-2 text-sm font-bold text-[var(--text)]">{deleteTarget.title}</p>
          <p className="text-sm text-[var(--dim)]">{deleteTarget.detail}</p>
          <p className="mt-3 rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]">{deleteTarget.role === "seller" ? t("del.sellerWhat") : t("del.buyerWhat")}</p>
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" aria-label={t("del.confirmBtn")} disabled={deleteAccount.isPending} onClick={() => deleteAccount.mutate()} className="rounded-lg bg-rose-600 px-4 py-2.5 font-display text-sm font-bold text-white disabled:opacity-50">{t("del.confirmBtn")}</button>
            <button type="button" aria-label={t("del.cancel")} onClick={() => setDeleteTarget(null)} className={ghostBtn}>{t("del.cancel")}</button>
          </div>
        </div>
      </div>)}
    </div>
  );
}


/* -------------------------------- Support --------------------------------- */

const FAQS: Record<Lang, Array<{ q: string; a: string }>> = {
  en: [
    {
      q: "How do I place an order?",
      a: "Create a buyer account (choose your country first — the phone and postal code follow your country), add a product to the cart, then at checkout enter your name, mobile number and full address with your postal code and place the order. At the payment step you choose: Pay on Delivery, or Pay First and then delivery.",
    },
    {
      q: "How many days does delivery take?",
      a: "Pakistan: 2–3 days (Rs 200 flat delivery, free over Rs 5,000). US, UK and Gulf: 5–8 days (Rs 1,500 flat). You can follow your order in My Orders — it moves from Pending to Shipment and then to Delivered. If anything is needed from you, Customer Service will message you in Live Chat.",
    },
    {
      q: "How do I become a seller, and how do I earn profit?",
      a: "From the Account page choose Register → Seller and complete the 3-step application: personal details, store details and one ID document (Aadhaar Card, Ration Card, PAN Card, Voter ID, Passport or National ID Card). Your application then goes to Customer Service for verification — once Customer Service verifies your account, you can add products from the main store to your store and start selling; every product shows its profit %. When a buyer orders it, the profit is yours. You can register and sign in with your mobile number or your Gmail — the other one is optional.",
    },
    {
      q: "When and how do I get my profit / wallet money?",
      a: "Profit from completed (delivered) orders is credited to your seller Wallet. From the Wallet in your Seller Dashboard you can request a withdrawal to your bank account or USDT address — Customer Service approves it and pays you outside the website. Deposits into the wallet also need Customer Service approval.",
    },
    {
      q: "Can a product be returned or exchanged?",
      a: "If a product arrives damaged or wrong, contact us within 7 days through live chat, a support ticket or WhatsApp — the team will guide you through exchange / refund.",
    },
    {
      q: "Which payment methods are accepted?",
      a: "At checkout you choose how to pay: Pay on Delivery (cash when your order arrives), or Pay First with Bank Account or USDT — for Pay First, type your transaction reference or attach a screenshot of your payment as proof, and your order is delivered after that.",
    },
  ],
  hi: [
    {
      q: "ऑर्डर कैसे करूँ?",
      a: "खरीदार खाता बनाएँ (पहले अपना देश चुनें — फ़ोन नंबर और डाक कोड आपके देश के हिसाब से होगा), प्रोडक्ट कार्ट में डालें, फिर चेकआउट पर नाम, मोबाइल नंबर और डाक कोड के साथ पूरा पता लिखकर ऑर्डर करें। भुगतान चरण में चुनें: डिलीवरी पर भुगतान, या पहले भुगतान और फिर डिलीवरी।",
    },
    {
      q: "डिलीवरी में कितने दिन लगते हैं?",
      a: "पाकिस्तान: 2–3 दिन (Rs 200 फ्लैट डिलीवरी, Rs 5,000 से ऊपर मुफ़्त)। अमेरिका, ब्रिटेन और खाड़ी: 5–8 दिन (Rs 1,500 फ्लैट)। आप अपना ऑर्डर मेरे ऑर्डर में देख सकते हैं — यह Pending से Shipment और फिर Delivered होता है। आपसे कुछ चाहिए होगा तो ग्राहक सेवा लाइव चैट में संदेश भेजेगी।",
    },
    {
      q: "विक्रेता कैसे बनूँ और मुनाफ़ा कैसे मिलेगा?",
      a: "खाता पेज से रजिस्टर → विक्रेता चुनें और 3 चरणों वाला आवेदन पूरा करें: व्यक्तिगत जानकारी, दुकान की जानकारी और एक पहचान दस्तावेज़ (आधार कार्ड, राशन कार्ड, पैन कार्ड, वोटर आईडी, पासपोर्ट या राष्ट्रीय पहचान पत्र)। फिर आपका आवेदन सत्यापन के लिए ग्राहक सेवा के पास जाता है — ग्राहक सेवा के सत्यापित करते ही आप मुख्य स्टोर से प्रोडक्ट अपनी दुकान में जोड़कर बिक्री शुरू कर सकते हैं — हर प्रोडक्ट पर मुनाफ़ा % लिखा होता है। खरीदार ऑर्डर करेगा तो मुनाफ़ा आपका होगा। रजिस्टर और साइन इन मोबाइल नंबर या Gmail से हो सकता है — दूसरा वैकल्पिक है।",
    },
    {
      q: "मुनाफ़ा / वॉलेट का पैसा कब और कैसे मिलेगा?",
      a: "पूर्ण (डिलीवर) ऑर्डर का मुनाफ़ा आपके विक्रेता वॉलेट में जुड़ता है। विक्रेता डैशबोर्ड के वॉलेट से आप अपने बैंक खाते या USDT पते पर निकासी का अनुरोध कर सकते हैं — ग्राहक सेवा मंज़ूरी देकर वेबसाइट के बाहर भुगतान करती है। वॉलेट में जमा के लिए भी ग्राहक सेवा की मंज़ूरी चाहिए।",
    },
    {
      q: "क्या प्रोडक्ट वापस / बदला जा सकता है?",
      a: "प्रोडक्ट खराब या गलत आए तो 7 दिन के अंदर लाइव चैट, सहायता टिकट या WhatsApp से संपर्क करें — टीम एक्सचेंज / रिफंड की प्रक्रिया बताएगी।",
    },
    {
      q: "भुगतान के कौन से तरीके हैं?",
      a: "चेकआउट पर आप चुनते हैं कि भुगतान कैसे होगा: डिलीवरी पर भुगतान (ऑर्डर आने पर नकद), या बैंक खाते या USDT से पहले भुगतान — पहले भुगतान के लिए अपने भुगतान की reference ID लिखें या स्क्रीनशॉट लगाएँ, उसके बाद आपका ऑर्डर डिलीवर होगा।",
    },
  ],
  ar: [
    {
      q: "كيف أقدّم طلبًا؟",
      a: "أنشئ حساب مشترٍ (اختر دولتك أولاً — رقم الهاتف والرمز البريدي يتبعان دولتك)، أضف منتجًا إلى السلة، ثم عند إتمام الشراء أدخل اسمك ورقم هاتفك المحمول وعنوانك الكامل مع الرمز البريدي وقدّم الطلب. في خطوة الدفع تختار: الدفع عند الاستلام، أو الدفع أولاً ثم التوصيل.",
    },
    {
      q: "كم يومًا يستغرق التوصيل؟",
      a: "باكستان: 2–3 أيام (200 روبية للتوصيل، ومجانًا للطلبات فوق 5,000 روبية). الولايات المتحدة وبريطانيا والخليج: 5–8 أيام (1,500 روبية). يمكنك متابعة طلبك في طلباتي — ينتقل من قيد الانتظار إلى الشحن ثم إلى تم التوصيل. إذا احتجنا منك شيئًا، ستراسلك خدمة العملاء في الدردشة المباشرة.",
    },
    {
      q: "كيف أصبح بائعًا، وكيف أربح الربح؟",
      a: "من صفحة الحساب اختر التسجيل ← بائع وأكمل الطلب المكوّن من 3 خطوات: البيانات الشخصية وبيانات المتجر ووثيقة هوية واحدة (بطاقة Aadhaar أو بطاقة التموين أو بطاقة PAN أو بطاقة الناخب أو جواز السفر أو بطاقة الهوية الوطنية). ثم يذهب طلبك إلى خدمة العملاء للتحقق — بمجرد أن تتحقق خدمة العملاء من حسابك، يمكنك إضافة منتجات من المتجر الرئيسي إلى متجرك وبدء البيع؛ يعرض كل منتج نسبة ربحه. عندما يطلبه مشترٍ، يكون الربح لك. يمكنك التسجيل وتسجيل الدخول برقم هاتفك المحمول أو Gmail — الآخر اختياري.",
    },
    {
      q: "متى وكيف أحصل على ربحي / أموال محفظتي؟",
      a: "يُضاف ربح الطلبات المكتملة (التي تم توصيلها) إلى محفظة البائع الخاصة بك. من المحفظة في لوحة تحكم البائع يمكنك طلب سحب إلى حسابك البنكي أو عنوان USDT — توافق خدمة العملاء وتدفع لك خارج الموقع. تحتاج الإيداعات في المحفظة أيضًا إلى موافقة خدمة العملاء.",
    },
    {
      q: "هل يمكن إرجاع منتج أو استبداله؟",
      a: "إذا وصل منتج تالفًا أو خاطئًا، تواصل معنا خلال 7 أيام عبر الدردشة المباشرة أو تذكرة دعم أو WhatsApp — سيرشدك الفريق خلال الاستبدال / الاسترداد.",
    },
    {
      q: "ما طرق الدفع المقبولة؟",
      a: "عند إتمام الشراء تختار طريقة الدفع: الدفع عند الاستلام (نقدًا عند وصول طلبك)، أو الدفع أولاً عبر الحساب البنكي أو USDT — للدفع أولاً اكتب رقم مرجع المعاملة أو أرفق لقطة شاشة لدفعتك كإثبات، ويتم توصيل طلبك بعد ذلك.",
    },
  ],
};

/* ------------------------- Chat attachments ------------------------- */

type ChatAttachmentData = { fileName: string; contentType: string; dataBase64: string };

const CHAT_FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const CHAT_FILE_MAX = 3 * 1024 * 1024;

// Reads + validates a picked chat file (images JPG/PNG, PDF; max 3 MB).
// Returns a written error for anything else — same style as the other
// uploads in the app.
async function readChatAttachment(
  file: File,
): Promise<{ ok: true; att: ChatAttachmentData } | { ok: false; error: string }> {
  if (!CHAT_FILE_TYPES.includes(file.type)) {
    return { ok: false, error: "Only JPG, PNG or PDF files can be attached in chat. Please choose an image or a PDF document." };
  }
  if (file.size > CHAT_FILE_MAX) {
    return { ok: false, error: "File is too large — maximum 3 MB. Please choose a smaller photo or document." };
  }
  if (file.size === 0) return { ok: false, error: "The selected file is empty." };
  const enc = await fileToBase64(file);
  return { ok: true, att: { fileName: file.name, contentType: enc.mimeType || file.type, dataBase64: enc.dataBase64 } };
}

// Reads + validates a deposit payment screenshot: JPG/PNG images only,
// max 3 MB (the same limit the server enforces in requestDeposit).
async function readDepositScreenshot(
  file: File,
): Promise<{ ok: true; att: ChatAttachmentData } | { ok: false; error: string }> {
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    return { ok: false, error: "Only JPG or PNG images can be attached as a payment screenshot. Please choose an image file (JPG or PNG)." };
  }
  if (file.size > CHAT_FILE_MAX) {
    return { ok: false, error: "Screenshot is too large — maximum 3 MB. Please choose a smaller image." };
  }
  if (file.size === 0) return { ok: false, error: "The selected screenshot file is empty." };
  const enc = await fileToBase64(file);
  return { ok: true, att: { fileName: file.name, contentType: enc.mimeType || file.type, dataBase64: enc.dataBase64 } };
}

// The 📎 picker + pending-file chip shown next to a chat message input.
function ChatAttachPicker({
  pending,
  onPick,
  onClear,
  pickerId,
}: {
  pending: ChatAttachmentData | null;
  onPick: (f: File | null) => void;
  onClear: () => void;
  pickerId: string;
}) {
  const { t } = useUi();
  return (
    <>
      <input
        id={pickerId}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        className="hidden"
        aria-label={t("sup.attach")}
        onChange={(e) => {
          onPick(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      <label
        htmlFor={pickerId}
        aria-label={t("sup.attach")}
        title={t("sup.attach")}
        className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] shadow-sm transition hover:border-[#0b7a5e]/40 hover:text-[#0b7a5e] hover:shadow"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden><path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
      </label>
      {pending && (
        <span className="order-first flex w-full min-w-0 items-center gap-1 rounded-lg bg-[var(--surface-alt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)]">
          <span className="min-w-0 flex-1 truncate">{pending.fileName}</span>
          <button type="button" aria-label={t("sup.removeAttachment")} onClick={onClear} className="shrink-0 px-1 font-bold text-rose-600">
            ✕
          </button>
        </span>
      )}
    </>
  );
}

// One message's attachment inside the thread: images show as a tappable
// thumbnail (tap = full-size view), PDFs as a document chip that opens
// in the viewer or downloads. The file URL is fetched per message from
// getChatAttachmentUrl, which only serves the thread owner / an Admin.
function ChatAttachmentView({ m, requesterId }: { m: ChatMessage; requesterId: number }) {
  const { t } = useUi();
  const [viewing, setViewing] = useState(false);
  const att = useQuery({
    queryKey: ["chat-attachment", requesterId, m.id],
    queryFn: () => api.getChatAttachmentUrl({ requesterId, messageId: m.id }),
    enabled: m.hasAttachment && requesterId > 0,
  });
  const signedAttUrl = useSignedBlobUrl(att.data?.url ?? null, m.hasAttachment && requesterId > 0);
  if (!m.hasAttachment) return null;
  const url = signedAttUrl;
  const name = att.data?.fileName ?? m.attachmentFileName ?? t("sup.attachment");
  const ct = att.data?.contentType ?? m.attachmentContentType ?? "";
  const size = att.data?.size ?? m.attachmentSize;
  const isImage = ct.startsWith("image/");
  const isPdf = ct === "application/pdf";
  return (
    <div className="mt-1.5">
      {isImage && url ? (
        <button type="button" aria-label={`${t("adm.openView")}: ${name}`} onClick={() => setViewing(true)} className="block overflow-hidden rounded-lg">
          <img src={url} alt={name} className="max-h-44 w-auto max-w-full rounded-lg object-cover" />
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-[var(--text)]">
          <span className="text-base">{isPdf ? "📄" : "📎"}</span>
          <span className="min-w-0 max-w-48 truncate text-xs font-bold">{name}</span>
          {size ? <span className="text-[10px] text-[var(--dim)]">{formatBytes(size)}</span> : null}
          {url && (
            <>
              <button type="button" aria-label={`${t("adm.openView")}: ${name}`} onClick={() => setViewing(true)} className="text-xs font-bold text-[var(--accent)]">
                {t("adm.openView")}
              </button>
              <a href={url} download={name} target="_blank" rel="noreferrer" aria-label={`${t("adm.download")}: ${name}`} className="text-xs font-bold text-[var(--accent)]">
                {t("adm.download")}
              </a>
            </>
          )}
        </div>
      )}
      {isImage && url && <p className="mt-0.5 text-[10px] opacity-70">📎 {name}</p>}
      {viewing && url && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={name}>
          <div className="my-6 w-full max-w-3xl rounded-2xl bg-[var(--surface)] p-4 shadow-2xl">
            <div className="flex items-center gap-2">
              <strong className="min-w-0 flex-1 truncate font-display text-[var(--text)]">{name}</strong>
              <a href={url} download={name} target="_blank" rel="noreferrer" className={ghostBtn + " px-3 py-1.5 text-xs"}>
                {t("adm.download")}
              </a>
              <button type="button" aria-label={t("menu.close")} onClick={() => setViewing(false)} className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[var(--text)]">
                ✕
              </button>
            </div>
            <div className="mt-3">
              {isPdf ? (
                <PdfViewer
                  src={url}
                  ariaLabel={name}
                  labels={{
                    loading: t("common.loading"),
                    loadError: "This PDF couldn’t be loaded.",
                    pageError: "This PDF page couldn’t be rendered.",
                    previousPage: "Previous",
                    nextPage: "Next",
                    pageIndicator: (pg, tot) => `Page ${pg} of ${tot}`,
                    navigationAriaLabel: `${name} pages`,
                    pageAriaLabel: (pg) => `${name}, page ${pg}`,
                  }}
                />
              ) : isImage ? (
                <img src={url} alt={name} className="max-h-[75vh] w-full rounded-lg object-contain" />
              ) : (
                <p className="py-8 text-center text-sm font-semibold text-[var(--text)]">{t("adm.unsupportedFile")}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// One chat bubble (customer or Admin side) with its text, attachment and
// timestamp — shared by the customer chat view and both Admin threads.
/* --------------------------- Support chat pieces -------------------------- */

// Dotted chat backdrop (support screens, customer + Admin): subtle dots
// over the page background, theme-aware through the border variable.
const chatBgStyle = {
  backgroundImage: "radial-gradient(var(--border) 1.1px, transparent 1.1px)",
  backgroundSize: "18px 18px",
} as const;

function AvatarInitial({ name, className = "h-10 w-10 text-sm", tone = "accent" }: { name: string; className?: string; tone?: "accent" | "teal" }) {
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-display font-extrabold ${tone === "teal" ? "bg-[#0b7a5e] text-white" : "bg-[var(--accent)] text-[var(--accent-ink)]"} ${className}`}>
      {initial}
    </span>
  );
}

function SendIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}

function chatDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function chatDayLabel(iso: string, todayLabel: string, yesterdayLabel: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return todayLabel;
  if (diffDays === 1) return yesterdayLabel;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// Short timestamp for conversation lists: time today, "Yesterday", else date.
function chatListTime(iso: string, yesterdayLabel: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (diffDays === 1) return yesterdayLabel;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// Message thread with day separators — shared by the customer Live Chat
// and the Admin Support Center so both read exactly the same way.
function ChatMessages({
  messages,
  requesterId,
  ownSender,
  ownLabel,
  otherLabel,
}: {
  messages: ChatMessage[];
  requesterId: number;
  ownSender: "customer" | "admin";
  ownLabel: string;
  otherLabel: string;
}) {
  const { t } = useUi();
  let lastDay = "";
  return (
    <>
      {messages.map((m) => {
        const day = chatDayKey(m.createdAt);
        const showDay = day !== lastDay;
        lastDay = day;
        return (
          <div key={m.id} className="flex flex-col gap-2">
            {showDay && (
              <p className="self-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--dim)] shadow-sm">
                {chatDayLabel(m.createdAt, t("sup.today"), t("sup.yesterday"))}
              </p>
            )}
            <ChatBubble m={m} requesterId={requesterId} ownSender={ownSender} ownLabel={ownLabel} otherLabel={otherLabel} />
          </div>
        );
      })}
    </>
  );
}

function ChatBubble({
  m,
  requesterId,
  ownSender,
  ownLabel,
  otherLabel,
}: {
  m: ChatMessage;
  requesterId: number;
  ownSender: "customer" | "admin";
  ownLabel: string;
  otherLabel: string;
}) {
  const own = m.sender === ownSender;
  return (
    <div
      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm sm:max-w-[75%] ${
        own
          ? "self-end rounded-br-md bg-[#0b7a5e] text-white"
          : "self-start rounded-bl-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
      }`}
    >
      {m.message && <p className="whitespace-pre-wrap break-words leading-relaxed">{m.message}</p>}
      <ChatAttachmentView m={m} requesterId={requesterId} />
      <p className={`mt-1 text-right text-[10px] ${own ? "text-white opacity-80" : "text-[var(--dim)]"}`}>
        {own ? ownLabel : otherLabel} · {new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
      </p>
    </div>
  );
}

// The dedicated chat view: opening Live Chat replaces the Support page
// with this screen (Back returns to Support). The layout is fixed —
// header on top, the message list in its OWN scrollable area in the
// middle, and the input row pinned at the bottom — so a long history
// never stretches the page or scrolls the input away. The view opens on
// the latest message, follows new messages while the user is at the
// bottom, and shows a "jump to latest" button when they scroll up.
function LiveChat({
  user,
  onNeedAuth,
  focusSignal,
}: {
  user: User;
  onNeedAuth: () => void;
  focusSignal?: number;
}) {
  const { t } = useUi();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [pendingAtt, setPendingAtt] = useState<ChatAttachmentData | null>(null);
  const [attErr, setAttErr] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [showJump, setShowJump] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stickRef = useRef(true);
  const chat = useQuery({
    queryKey: ["chat-messages", user?.id],
    queryFn: () => api.listChatMessages({ userId: user!.id }),
    enabled: !!user && user.role !== "admin",
    refetchInterval: 20000, refetchIntervalInBackground: false,
  });
  const send = useMutation({
    mutationFn: () =>
      api.sendChatMessage({
        userId: user!.id,
        message: draft,
        ...(pendingAtt ? { attachment: pendingAtt } : {}),
      }),
    onSuccess: (r) => {
      if (!r.ok) {
        setSendErr(r.error ?? "The message could not be sent. Please try again.");
        return;
      }
      setSendErr(null);
      setDraft("");
      setPendingAtt(null);
      stickRef.current = true;
      queryClient.invalidateQueries({ queryKey: ["chat-messages"] });
    },
    onError: (e) => setSendErr(String(e)),
  });
  const messages = chat.data?.messages ?? [];

  // Opening Live Chat marks admin replies seen, so the Support dot
  // clears and stays gone after reload (mirrors the Wallet dot).
  // Fires once per new admin message, including replies that arrive
  // while the chat is open (the thread polls every 5s).
  const markChatSeen = useMutation({
    mutationFn: () => api.markChatSeen({ userId: user!.id }),
    onSuccess: () => {
      queryClient.setQueryData(["chat-unread", user?.id], { unreadCount: 0 });
    },
  });
  const lastAdminIdRef = useRef(-1);
  useEffect(() => {
    if (!user || user.role === "admin") return;
    const adminIds = messages.filter((m) => m.sender === "admin").map((m) => m.id);
    const last = adminIds[adminIds.length - 1];
    if (last === undefined || last === lastAdminIdRef.current) return;
    lastAdminIdRef.current = last;
    markChatSeen.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  const scrollToLatest = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  // Follow new messages only while the user is at (or near) the bottom;
  // when they have scrolled up to read history, leave them there and
  // offer the jump-to-latest button instead.
  useEffect(() => {
    if (stickRef.current) scrollToLatest();
    else if (messages.length > 0) setShowJump(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  // Arriving here from ANY chat entry point (the App bumps focusSignal
  // on every one): once the thread has loaded, land on the latest
  // message and focus the input — the chat opens ready to use.
  const focusedForRef = useRef(-1);
  useEffect(() => {
    if (!user || user.role === "admin") return;
    if (chat.isPending) return; // wait for the async thread load
    const signal = focusSignal ?? 0;
    if (focusedForRef.current === signal) return;
    focusedForRef.current = signal;
    const timer = window.setTimeout(() => {
      stickRef.current = true;
      scrollToLatest();
    }, 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSignal, chat.isPending, user?.id, user?.role]);

  async function pickAttachment(f: File | null) {
    setAttErr(null);
    if (!f) return;
    const r = await readChatAttachment(f);
    if (!r.ok) {
      setAttErr(r.error);
      return;
    }
    setPendingAtt(r.att);
  }

  return (
    <section
      aria-label={t("sup.liveTitle")}
      className="flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm"
      style={{ height: "min(32rem, calc(100dvh - var(--header-h, 3.5rem) - 13.5rem))", minHeight: "18rem" }}
    >
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-3 py-2.5 sm:px-4">
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0b7a5e] text-white shadow-md">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></svg>
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[15px] font-bold leading-tight text-[var(--text)]">{t("sup.liveTitle")}</h3>
          <p className="truncate text-xs leading-snug text-[var(--dim)]">{t("sup.liveSub")}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--success-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--success-text)]">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {t("sup.tabLive")}
        </span>
      </div>
      {!user || user.role === "admin" ? (
        <div className="flex flex-1 flex-col items-center justify-center bg-[var(--bg)] px-4 py-10 text-center" style={chatBgStyle}>
          <span aria-hidden className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0b7a5e] text-2xl text-white shadow-md">🎧</span>
          <h4 className="mt-4 font-display text-lg font-extrabold text-[var(--text)]">{t("sup.welcomeT")}</h4>
          <p className="mt-1 max-w-sm text-sm leading-relaxed text-[var(--dim)]">{user ? t("sup.adminNote") : t("sup.liveSignIn")}</p>
          {!user && (
            <button type="button" onClick={onNeedAuth} className="mt-4 rounded-full bg-[#0b7a5e] px-5 py-2.5 text-sm font-bold text-white shadow-md transition hover:bg-[#096a51] hover:shadow-lg">
              {t("header.signIn")}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              className="flex h-full flex-col gap-2 overflow-y-auto bg-[var(--bg)] p-3 sm:p-4"
              style={chatBgStyle}
              aria-label="Live chat messages"
              onScroll={(e) => {
                const el = e.currentTarget;
                const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                stickRef.current = nearBottom;
                setShowJump(!nearBottom);
              }}
            >
              {chat.isPending ? (
                <p className="py-4 text-center text-sm text-[var(--dim)]">{t("common.loading")}</p>
              ) : messages.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-4 py-6 text-center">
                  <span aria-hidden className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0b7a5e] text-2xl text-white shadow-md">🎧</span>
                  <h4 className="mt-3.5 font-display text-lg font-extrabold text-[var(--text)]">{t("sup.welcomeT")}</h4>
                  <p className="mt-1 max-w-sm text-sm leading-relaxed text-[var(--dim)]">{t("sup.welcomeSub")}</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {[t("sup.quickOrder"), t("sup.quickSeller"), t("sup.quickPayment")].map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => {
                          setDraft(q);
                          inputRef.current?.focus({ preventScroll: true });
                        }}
                        className="rounded-full border border-[#0b7a5e]/30 bg-[var(--surface)] px-3.5 py-1.5 text-[13px] font-semibold text-[#0b7a5e] shadow-sm transition hover:bg-[#0b7a5e]/10 hover:shadow"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <ChatMessages messages={messages} requesterId={user.id} ownSender="customer" ownLabel={t("sup.you")} otherLabel={t("sup.admin")} />
              )}
            </div>
            {showJump && messages.length > 0 && (
              <button
                type="button"
                aria-label={t("sup.jumpLatest")}
                onClick={() => {
                  stickRef.current = true;
                  setShowJump(false);
                  scrollToLatest();
                }}
                className="absolute bottom-3 right-3 rounded-full bg-[#0b7a5e] px-3 py-1.5 text-xs font-bold text-white shadow-lg"
              >
                {t("sup.jumpLatest")}
              </button>
            )}
          </div>
          <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 sm:px-4">
            <p className="mb-1.5 text-[11px] leading-snug text-[var(--dim)]">{t("sup.attachHint")}</p>
            {attErr && (
              <p role="alert" className="mb-1.5 text-sm font-semibold text-rose-600">
                ⚠ {attErr}
              </p>
            )}
            {sendErr && (
              <p role="alert" className="mb-1.5 text-sm font-semibold text-rose-600">
                ⚠ {sendErr}
              </p>
            )}
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (draft.trim() || pendingAtt) send.mutate();
              }}
            >
              <ChatAttachPicker pickerId="live-chat-attach" pending={pendingAtt} onPick={pickAttachment} onClear={() => setPendingAtt(null)} />
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("sup.chatPh")}
                className={inputCls + " h-11 min-w-0 flex-1 rounded-full! px-4! shadow-sm"}
                aria-label="Type a message to Customer Service"
              />
              <button
                type="submit"
                aria-label="Send chat message"
                disabled={(!draft.trim() && !pendingAtt) || send.isPending}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0b7a5e] text-white shadow-md transition enabled:hover:bg-[#096a51] enabled:hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SendIcon />
              </button>
            </form>
          </div>
        </>
      )}
    </section>
  );
}

function SupportView({
  user,
  settings,
  onNeedAuth,
  focusSignal,
}: {
  user: User;
  settings: ApiResponse<typeof api, "getSettings"> | undefined;
  onNeedAuth: () => void;
  focusSignal?: number;
  startInChat?: boolean;
}) {
  const { t, lang } = useUi();
  const queryClient = useQueryClient();
  // Landing rule (owner's instruction 2026-12-14, DealX style):
  // clicking Support opens DIRECTLY on the Live Support tab with the
  // chat already open under the tabs — no overview card, no extra
  // "Open Chat" click, no Back button. Tickets and FAQ are the other
  // tabs; WhatsApp/Telegram/Email are quick-contact pills.
  const [form, setForm] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
    subject: "",
    message: "",
  });
  const [sent, setSent] = useState(false);
  const myTickets = useQuery({
    queryKey: ["my-tickets", user?.id],
    queryFn: () => api.listMyTickets({ userId: user!.id }),
    enabled: !!user,
  });
  const create = useMutation({
    mutationFn: () =>
      api.createTicket({
        userId: user?.id ?? null,
        name: form.name,
        email: form.email,
        subject: form.subject,
        message: form.message,
      }),
    onSuccess: () => {
      setSent(true);
      setForm({ ...form, subject: "", message: "" });
      queryClient.invalidateQueries({ queryKey: ["my-tickets"] });
      queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  const [supTab, setSupTab] = useState<"live" | "tickets" | "faq">("live");
  const chatUnreadQ = useQuery({
    queryKey: ["chat-unread", user?.id],
    queryFn: () => api.getChatUnread({ userId: user!.id }),
    enabled: !!user && user.role !== "admin",
    refetchInterval: 120000, refetchIntervalInBackground: false,
  });
  const chatUnread = chatUnreadQ.data?.unreadCount ?? 0;

  // Support numbers may be saved in national or international form. A
  // 10-digit number is treated as Indian (+91, unchanged behaviour); an
  // 11-digit 0-prefixed number is treated as Pakistani national format
  // (03XX…) and becomes +92 — the old code prefixed 91 here and routed
  // Pakistani taps to a wrong Indian number. A leading 00 is stripped
  // first; anything already in international form passes through.
  const whatsappDigits = (settings?.supportWhatsapp ?? "").replace(/[^0-9]/g, "").replace(/^00/, "");
  const whatsappIntl = whatsappDigits.length === 11 && whatsappDigits.startsWith("0")
    ? `92${whatsappDigits.slice(1)}`
    : whatsappDigits.length === 10
      ? `91${whatsappDigits}`
      : whatsappDigits;
  // Telegram contact (Admin → Settings): the saved value may be a
  // username (with or without @) or a full t.me link; both resolve
  // to a t.me URL for the support page button.
  const telegramRaw = (settings?.supportTelegram ?? "").trim();
  const telegramLink = telegramRaw
    ? /^https?:\/\//i.test(telegramRaw)
      ? telegramRaw
      : `https://t.me/${telegramRaw.replace(/^@/, "")}`
    : "";

  return (
    <div>
      <h2 className="font-display text-2xl font-bold text-[var(--text)]">{t("sup.title")}</h2>

      {/* Support tabs — Live Support / Tickets / FAQ, with quick-contact
          pills for the channels the Admin has switched on. */}
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-sm" role="tablist" aria-label={t("sup.title")}>
        {([
          { id: "live" as const, label: `${t("sup.tabLive")}`, badge: chatUnread },
          { id: "tickets" as const, label: `🎫 ${t("sup.tabTickets")}`, badge: 0 },
          { id: "faq" as const, label: `❓ ${t("sup.tabFaq")}`, badge: 0 },
        ]).map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={supTab === tb.id}
            onClick={() => setSupTab(tb.id)}
            className={`relative flex-1 rounded-full px-3 py-2.5 text-sm font-bold transition sm:flex-none sm:px-5 ${supTab === tb.id ? "bg-[#0b7a5e] text-white shadow-md" : "text-[var(--dim)] hover:bg-[#0b7a5e]/10 hover:text-[#0b7a5e]"}`}
          >
            {tb.label}
            {tb.badge > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--alert)] px-1 text-[11px] font-extrabold text-[var(--alert-ink)] shadow">
                {tb.badge}
              </span>
            )}
          </button>
        ))}
        <span className="ml-auto flex flex-wrap gap-2">
          {settings?.supportWhatsapp && (
            <a href={`https://wa.me/${whatsappIntl}`} target="_blank" rel="noreferrer" className="rounded-full bg-[#25d366]/15 px-3.5 py-2 text-[13px] font-bold text-[#128c4b] transition hover:bg-[#25d366]/25">
              WhatsApp ↗
            </a>
          )}
          {telegramLink && (
            <a href={telegramLink} target="_blank" rel="noreferrer" className="rounded-full bg-[#229ED9]/15 px-3.5 py-2 text-[13px] font-bold text-[#1b7fb0] transition hover:bg-[#229ED9]/25">
              Telegram ↗
            </a>
          )}
          {settings?.supportEmail && (
            <a href={`mailto:${settings.supportEmail}`} className="rounded-full bg-[var(--gold)]/20 px-3.5 py-2 text-[13px] font-bold text-[var(--text)] transition hover:bg-[var(--gold)]/30">
              ✉️ Email ↗
            </a>
          )}
        </span>
      </div>

      {supTab === "live" && (
        <div className="mt-4">
          <LiveChat user={user} onNeedAuth={onNeedAuth} focusSignal={focusSignal} />
        </div>
      )}

      {supTab === "faq" && (
        <>
          <h3 className="mt-5 font-display text-lg font-bold text-[var(--text)]">{t("sup.faqT")}</h3>
          <div className="mt-3 flex flex-col gap-2">
            {FAQS[lang].map((f) => (
              <details
                key={f.q}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 shadow-sm"
              >
                <summary className="cursor-pointer font-semibold text-[var(--text)]">{f.q}</summary>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{f.a}</p>
              </details>
            ))}
          </div>
        </>
      )}

      {supTab === "tickets" && (
        <>
      <h3 className="mt-5 font-display text-lg font-bold text-[var(--text)]">{t("sup.ticketT")}</h3>
      {sent && (
        <p role="status" className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm font-medium text-[var(--text)]">
          {t("sup.ticketSent")}
          {user ? t("sup.ticketSentIn") : "."}
        </p>
      )}
      <form
        className="mt-3 flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setSent(false);
          create.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("sup.yourName")}>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} aria-label="Your name for ticket" />
          </Field>
          <Field label={t("acc.email")}>
            <input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} aria-label="Your email for ticket" />
          </Field>
        </div>
        <Field label={t("sup.subject")}>
          <input required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder={t("sup.subjectPh")} className={inputCls} aria-label="Ticket subject" />
        </Field>
        <Field label={t("sup.message")}>
          <textarea required rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={inputCls} aria-label="Ticket message" />
        </Field>
        {create.error && <p className="text-sm text-rose-600">{String(create.error)}</p>}
        <button type="submit" disabled={create.isPending} className={primaryBtn + " self-start"}>
          {create.isPending ? t("sup.sending") : t("sup.submitTicket")}
        </button>
      </form>

      {user && (
        <>
          <h3 className="mt-7 font-display text-lg font-bold text-[var(--text)]">{t("sup.myTickets")}</h3>
          {(myTickets.data?.tickets ?? []).length === 0 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">{t("sup.noTickets")}</p>
          ) : (
            <div className="mt-3 flex flex-col gap-3">
              {(myTickets.data?.tickets ?? []).map((tk: Ticket) => (
                <div key={tk.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[var(--text)]">{tk.subject}</strong>
                    <StatusBadge status={tk.status} />
                    <span className="ml-auto text-xs text-[var(--dim)]">
                      {new Date(tk.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--dim)]">{tk.message}</p>
                  {tk.reply && (
                    <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
                      <strong>{t("sup.teamReply")}</strong> {tk.reply}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}

/* ------------------------------ Info pages -------------------------------- */
/* About / Privacy / Terms / Returns in English, Hindi and Arabic. Factual only: no
   personal details, no phone numbers, no addresses — contact is always
   the in-app Live Chat, which is the one support channel every account
   already has. */

type InfoPageId = "about" | "privacy" | "terms" | "returns";

const INFO_PAGES_EN: Record<InfoPageId, { title: string; sections: { heading: string; body: string[] }[] }> = {
  about: {
    title: "About sheinmart",
    sections: [
      {
        heading: "What is sheinmart?",
        body: [
          "sheinmart is an independent online shopping marketplace. Buyers browse products from many sellers in one place, and sellers run their own store inside the marketplace.",
        ],
      },
      {
        heading: "How it works",
        body: [
          "The store owner runs one main store. Sellers open a seller account, add products from the main store to their own store, and earn a set profit percentage on every sale.",
          "Buyers order from the seller's store. Prices shown already include the seller's profit on top of the base price.",
        ],
      },
      {
        heading: "Ordering and payment",
        body: [
          "Buyers can pay Cash on Delivery, or pay first using bank transfer or USDT where enabled. Prepaid orders are checked by Customer Service before they are handed to the seller, so sellers only see verified orders.",
        ],
      },
      {
        heading: "Verified sellers",
        body: [
          "A new seller account stays Pending Verification until Customer Service checks the application. Only verified sellers can add products and sell.",
          "sheinmart is not affiliated with Amazon or SHEIN.",
        ],
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    sections: [
      {
        heading: "What we collect",
        body: [
          "Account details you give us when you register: your name, email address or mobile number, and country.",
          "Order details: delivery name, phone number, address and city, needed to deliver your order.",
          "Messages you send to Customer Service through Live Chat.",
          "If you apply as a seller: the store details and documents you submit for verification.",
        ],
      },
      {
        heading: "How it is used",
        body: [
          "To run your account, process and deliver orders, show your orders and wallet, and answer your support messages.",
          "Seller documents are used only to verify the seller account and are visible only to Customer Service.",
        ],
      },
      {
        heading: "Passwords",
        body: [
          "Passwords are stored in hashed form and are never shown to anyone, including Customer Service. If you forget your password, use the Forgot Password flow, which contacts Customer Service through Live Chat.",
        ],
      },
      {
        heading: "What we do not do",
        body: [
          "We do not sell your personal details to third parties.",
          "You can update your account details from your Account page. If you want your account removed, contact Customer Service through Live Chat.",
        ],
      },
    ],
  },
  terms: {
    title: "Terms of Use",
    sections: [
      {
        heading: "Using sheinmart",
        body: [
          "By using sheinmart you agree to these terms. The current version of this page applies.",
        ],
      },
      {
        heading: "Buyers",
        body: [
          "Please give accurate delivery details. Cash on Delivery orders are paid when the order arrives.",
          "Prepaid orders stay under verification until Customer Service confirms the payment. Only then is the order handed to the seller.",
        ],
      },
      {
        heading: "Sellers",
        body: [
          "Seller accounts must be verified by Customer Service before selling. Sellers must ship the orders they accept.",
          "Wallet earnings follow the store's wallet rules: the order cost is held while an order is shipped, and the full order value is credited to the seller's available balance when Customer Service completes the order.",
        ],
      },
      {
        heading: "Accounts and listings",
        body: [
          "You are responsible for keeping your login details safe. Customer Service may remove accounts that misuse the platform or submit false information.",
          "Some product photos are representative photos from the same category.",
        ],
      },
    ],
  },
  returns: {
    title: "Returns & Refunds",
    sections: [
      {
        heading: "Cancelling an order",
        body: [
          "You can cancel an order from My Orders where the cancel option is available. Cancelled orders return the items to stock.",
        ],
      },
      {
        heading: "Prepaid orders",
        body: [
          "If a prepaid payment is not verified, the order is cancelled, the items return to stock, and you are notified in My Orders and Live Chat.",
          "If you already sent a payment for a cancelled prepaid order, contact Customer Service through Live Chat so the payment can be resolved.",
        ],
      },
      {
        heading: "Cash on Delivery",
        body: [
          "You pay when the order arrives. If there is a problem with a delivered order, contact Customer Service through Live Chat with your order number.",
        ],
      },
      {
        heading: "Damaged or wrong product",
        body: [
          "If a product arrives damaged or wrong, contact Customer Service within 7 days of delivery through Live Chat. The team will guide you through exchange or refund.",
        ],
      },
      {
        heading: "Reviews",
        body: [
          "After an order is delivered, buyers can leave a verified-purchase review on the products they received.",
        ],
      },
    ],
  },
};

const INFO_PAGES_HI: Record<InfoPageId, { title: string; sections: { heading: string; body: string[] }[] }> = {
  about: {
    title: "sheinmart के बारे में",
    sections: [
      { heading: "sheinmart क्या है?", body: ["sheinmart एक स्वतंत्र ऑनलाइन शॉपिंग मार्केटप्लेस है। खरीदार एक ही जगह कई विक्रेताओं के प्रोडक्ट देखते हैं, और विक्रेता मार्केटप्लेस के अंदर अपनी दुकान चलाते हैं।"] },
      { heading: "यह कैसे काम करता है", body: ["दुकान मालिक एक मुख्य दुकान चलाता है। विक्रेता विक्रेता खाता खोलते हैं, मुख्य दुकान से प्रोडक्ट अपनी दुकान में जोड़ते हैं, और हर बिक्री पर तय मुनाफ़ा प्रतिशत कमाते हैं।", "खरीदार विक्रेता की दुकान से ऑर्डर करते हैं। दिखाए गए दाम में आधार दाम के ऊपर विक्रेता का मुनाफ़ा पहले से शामिल होता है।"] },
      { heading: "ऑर्डर और भुगतान", body: ["खरीदार कैश ऑन डिलीवरी से भुगतान कर सकते हैं, या जहाँ उपलब्ध हो बैंक ट्रांसफर या USDT से पहले भुगतान कर सकते हैं। पहले भुगतान वाले ऑर्डर विक्रेता को देने से पहले कस्टमर सर्विस द्वारा जाँचे जाते हैं, ताकि विक्रेताओं को केवल वेरिफाई किए गए ऑर्डर दिखें।"] },
      { heading: "वेरिफाई किए गए विक्रेता", body: ["नया विक्रेता खाता तब तक वेरिफिकेशन लंबित रहता है जब तक कस्टमर सर्विस आवेदन की जाँच न कर ले। केवल वेरिफाई किए गए विक्रेता ही प्रोडक्ट जोड़ और बेच सकते हैं।", "sheinmart का Amazon या SHEIN से कोई संबंध नहीं है।"] },
    ],
  },
  privacy: {
    title: "गोपनीयता नीति",
    sections: [
      { heading: "हम क्या जानकारी लेते हैं", body: ["रजिस्टर करते समय आपके द्वारा दी गई खाता जानकारी: आपका नाम, ईमेल पता या मोबाइल नंबर, और देश।", "ऑर्डर की जानकारी: डिलीवरी का नाम, फ़ोन नंबर, पता और शहर, जो आपका ऑर्डर पहुँचाने के लिए ज़रूरी है।", "Live Chat के ज़रिए कस्टमर सर्विस को भेजे गए आपके संदेश।", "यदि आप विक्रेता के रूप में आवेदन करते हैं: वेरिफिकेशन के लिए जमा की गई दुकान की जानकारी और दस्तावेज़।"] },
      { heading: "इसका उपयोग कैसे होता है", body: ["आपका खाता चलाने, ऑर्डर प्रोसेस और डिलीवर करने, आपके ऑर्डर और वॉलेट दिखाने, और आपके सहायता संदेशों का जवाब देने के लिए।", "विक्रेता के दस्तावेज़ केवल विक्रेता खाते की वेरिफिकेशन के लिए उपयोग होते हैं और केवल कस्टमर सर्विस को दिखते हैं।"] },
      { heading: "पासवर्ड", body: ["पासवर्ड हैश किए गए रूप में रखे जाते हैं और किसी को नहीं दिखाए जाते, कस्टमर सर्विस को भी नहीं। यदि आप पासवर्ड भूल जाएँ, तो Forgot Password तरीका अपनाएँ, जो Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करता है।"] },
      { heading: "हम क्या नहीं करते", body: ["हम आपकी व्यक्तिगत जानकारी तीसरे पक्ष को नहीं बेचते।", "आप अपने Account पेज से अपनी खाता जानकारी अपडेट कर सकते हैं। यदि आप अपना खाता हटवाना चाहते हैं, तो Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करें।"] },
    ],
  },
  terms: {
    title: "उपयोग की शर्तें",
    sections: [
      { heading: "sheinmart का उपयोग", body: ["sheinmart का उपयोग करके आप इन शर्तों से सहमत होते हैं। इस पेज का वर्तमान संस्करण लागू होता है।"] },
      { heading: "खरीदार", body: ["कृपया सही डिलीवरी जानकारी दें। कैश ऑन डिलीवरी ऑर्डर का भुगतान ऑर्डर आने पर किया जाता है।", "पहले भुगतान वाले ऑर्डर तब तक वेरिफिकेशन में रहते हैं जब तक कस्टमर सर्विस भुगतान की पुष्टि न कर दे। तभी ऑर्डर विक्रेता को दिया जाता है।"] },
      { heading: "विक्रेता", body: ["बेचने से पहले विक्रेता खातों की वेरिफिकेशन कस्टमर सर्विस द्वारा होनी चाहिए। विक्रेताओं को अपने स्वीकार किए गए ऑर्डर भेजने होंगे।", "वॉलेट की कमाई दुकान के वॉलेट नियमों के अनुसार होती है: ऑर्डर भेजे जाने के दौरान ऑर्डर की लागत रोकी जाती है, और कस्टमर सर्विस द्वारा ऑर्डर पूरा करने पर पूरा ऑर्डर मूल्य विक्रेता के उपलब्ध बैलेंस में जुड़ जाता है।"] },
      { heading: "खाते और लिस्टिंग", body: ["अपनी लॉगिन जानकारी सुरक्षित रखना आपकी ज़िम्मेदारी है। कस्टमर सर्विस उन खातों को हटा सकती है जो प्लेटफ़ॉर्म का दुरुपयोग करते हैं या गलत जानकारी जमा करते हैं।", "कुछ प्रोडक्ट फ़ोटो उसी श्रेणी की प्रतिनिधि फ़ोटो हैं।"] },
    ],
  },
  returns: {
    title: "रिटर्न और रिफंड",
    sections: [
      { heading: "ऑर्डर रद्द करना", body: ["जहाँ रद्द करने का विकल्प उपलब्ध हो, आप My Orders से ऑर्डर रद्द कर सकते हैं। रद्द किए गए ऑर्डर के आइटम स्टॉक में वापस आ जाते हैं।"] },
      { heading: "पहले भुगतान वाले ऑर्डर", body: ["यदि पहले किए गए भुगतान की वेरिफिकेशन न हो, तो ऑर्डर रद्द कर दिया जाता है, आइटम स्टॉक में वापस आ जाते हैं, और आपको My Orders और Live Chat में सूचना मिलती है।", "यदि आपने रद्द किए गए पहले-भुगतान ऑर्डर के लिए पहले ही भुगतान भेज दिया है, तो Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करें ताकि भुगतान का समाधान हो सके।"] },
      { heading: "कैश ऑन डिलीवरी", body: ["आप भुगतान ऑर्डर आने पर करते हैं। डिलीवर किए गए ऑर्डर में कोई समस्या हो तो अपने ऑर्डर नंबर के साथ Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करें।"] },
      { heading: "खराब या गलत प्रोडक्ट", body: ["यदि प्रोडक्ट खराब या गलत आए, तो डिलीवरी के 7 दिनों के अंदर Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करें। टीम एक्सचेंज या रिफंड की प्रक्रिया में आपका मार्गदर्शन करेगी।"] },
      { heading: "समीक्षाएँ", body: ["ऑर्डर डिलीवर होने के बाद खरीदार मिले हुए प्रोडक्ट पर वेरिफाइड-खरीद समीक्षा दे सकते हैं।"] },
    ],
  },
};

const INFO_PAGES_AR: Record<InfoPageId, { title: string; sections: { heading: string; body: string[] }[] }> = {
  about: {
    title: "حول sheinmart",
    sections: [
      { heading: "ما هو sheinmart؟", body: ["sheinmart سوق تسوق إلكتروني مستقل. يتصفح المشترون منتجات العديد من البائعين في مكان واحد، ويدير البائعون متاجرهم الخاصة داخل السوق."] },
      { heading: "كيف يعمل", body: ["يدير مالك المتجر متجرًا رئيسيًا واحدًا. يفتح البائعون حساب بائع، ويضيفون منتجات من المتجر الرئيسي إلى متجرهم، ويكسبون نسبة ربح محددة على كل عملية بيع.", "يطلب المشترون من متجر البائع. الأسعار المعروضة تشمل ربح البائع فوق السعر الأساسي."] },
      { heading: "الطلب والدفع", body: ["يمكن للمشترين الدفع عند الاستلام، أو الدفع أولاً عبر التحويل البنكي أو USDT حيثما كان متاحًا. تتحقق خدمة العملاء من الطلبات المدفوعة مسبقًا قبل تسليمها إلى البائع، بحيث لا يرى البائعون إلا الطلبات الموثقة."] },
      { heading: "بائعون موثقون", body: ["يبقى حساب البائع الجديد قيد التحقق حتى تفحص خدمة العملاء الطلب. البائعون الموثقون فقط يمكنهم إضافة المنتجات والبيع.", "sheinmart غير تابع لـ Amazon أو SHEIN."] },
    ],
  },
  privacy: {
    title: "سياسة الخصوصية",
    sections: [
      { heading: "ما الذي نجمعه", body: ["بيانات الحساب التي تقدمها عند التسجيل: اسمك وعنوان بريدك الإلكتروني أو رقم هاتفك المحمول ودولتك.", "بيانات الطلب: اسم التوصيل ورقم الهاتف والعنوان والمدينة، اللازمة لتوصيل طلبك.", "الرسائل التي ترسلها إلى خدمة العملاء عبر الدردشة المباشرة.", "إذا تقدمت كبائع: بيانات المتجر والوثائق التي تقدمها للتحقق."] },
      { heading: "كيف تُستخدم", body: ["لتشغيل حسابك ومعالجة الطلبات وتوصيلها وعرض طلباتك ومحفظتك والرد على رسائل الدعم الخاصة بك.", "تُستخدم وثائق البائع فقط للتحقق من حساب البائع ولا تظهر إلا لخدمة العملاء."] },
      { heading: "كلمات المرور", body: ["تُحفظ كلمات المرور بصورة مشفرة ولا تُعرض على أي شخص، بما في ذلك خدمة العملاء. إذا نسيت كلمة المرور، استخدم طريقة نسيت كلمة المرور، التي تتواصل مع خدمة العملاء عبر الدردشة المباشرة."] },
      { heading: "ما لا نفعله", body: ["لا نبيع بياناتك الشخصية لأطراف ثالثة.", "يمكنك تحديث بيانات حسابك من صفحة حسابك. إذا أردت حذف حسابك، تواصل مع خدمة العملاء عبر الدردشة المباشرة."] },
    ],
  },
  terms: {
    title: "شروط الاستخدام",
    sections: [
      { heading: "استخدام sheinmart", body: ["باستخدامك sheinmart فأنت توافق على هذه الشروط. تنطبق النسخة الحالية من هذه الصفحة."] },
      { heading: "المشترون", body: ["يرجى تقديم بيانات توصيل صحيحة. تُدفع طلبات الدفع عند الاستلام عند وصول الطلب.", "تبقى الطلبات المدفوعة مسبقًا قيد التحقق حتى تؤكد خدمة العملاء الدفع. عندها فقط يُسلَّم الطلب إلى البائع."] },
      { heading: "البائعون", body: ["يجب أن تتحقق خدمة العملاء من حسابات البائعين قبل البيع. يجب على البائعين شحن الطلبات التي يقبلونها.", "تخضع أرباح المحفظة لقواعد محفظة المتجر: تُحجز تكلفة الطلب أثناء شحنه، وتُضاف قيمة الطلب كاملة إلى الرصيد المتاح للبائع عندما تكمل خدمة العملاء الطلب."] },
      { heading: "الحسابات والقوائم", body: ["أنت مسؤول عن الحفاظ على بيانات تسجيل الدخول الخاصة بك. قد تحذف خدمة العملاء الحسابات التي تسيء استخدام المنصة أو تقدم معلومات خاطئة.", "بعض صور المنتجات صور تمثيلية من نفس الفئة."] },
    ],
  },
  returns: {
    title: "الإرجاع والاسترداد",
    sections: [
      { heading: "إلغاء طلب", body: ["يمكنك إلغاء طلب من طلباتي حيثما يتوفر خيار الإلغاء. تعود منتجات الطلبات الملغاة إلى المخزون."] },
      { heading: "الطلبات المدفوعة مسبقًا", body: ["إذا لم يتم التحقق من دفعة مسبقة، يُلغى الطلب وتعود المنتجات إلى المخزون ويتم إشعارك في طلباتي والدردشة المباشرة.", "إذا كنت قد أرسلت دفعة لطلب مدفوع مسبقًا تم إلغاؤه، تواصل مع خدمة العملاء عبر الدردشة المباشرة حتى يمكن حل الدفعة."] },
      { heading: "الدفع عند الاستلام", body: ["تدفع عند وصول الطلب. إذا كانت هناك مشكلة في طلب تم توصيله، تواصل مع خدمة العملاء عبر الدردشة المباشرة مع رقم طلبك."] },
      { heading: "منتج تالف أو خاطئ", body: ["إذا وصل منتج تالفًا أو خاطئًا، تواصل مع خدمة العملاء خلال 7 أيام من التوصيل عبر الدردشة المباشرة. سيرشدك الفريق خلال الاستبدال أو الاسترداد."] },
      { heading: "التقييمات", body: ["بعد توصيل الطلب، يمكن للمشترين ترك تقييم شراء موثق على المنتجات التي استلموها."] },
    ],
  },
};

const INFO_PAGES: Record<Lang, Record<InfoPageId, { title: string; sections: { heading: string; body: string[] }[] }>> = {
  en: INFO_PAGES_EN,
  hi: INFO_PAGES_HI,
  ar: INFO_PAGES_AR,
};

const INFO_UI: Record<Lang, { back: string; questions: string; contact: string; openChat: string; who: string; operatedBy: string; reg: string; termsBiz: (n: string, a: string, r: string) => string; privacyBiz: (n: string, a: string) => string }> = {
  en: {
    back: "← Back to shop", questions: "Questions?", contact: "Contact Customer Service through Live Chat in the app.",
    openChat: "Open Live Chat", who: "Who runs sheinmart?", operatedBy: "Operated by", reg: "Registration / NTN",
    termsBiz: (n, a, r) => `This website is operated by ${n}${a ? `, ${a}` : ""}${r ? ` — Registration / NTN: ${r}` : ""}.`,
    privacyBiz: (n, a) => `The data controller for this store is ${n}${a ? `, ${a}` : ""}.`,
  },
  hi: {
    back: "← दुकान पर वापस", questions: "कोई सवाल?", contact: "ऐप में Live Chat के ज़रिए कस्टमर सर्विस से संपर्क करें।",
    openChat: "Live Chat खोलें", who: "sheinmart कौन चलाता है?", operatedBy: "संचालक", reg: "पंजीकरण / NTN",
    termsBiz: (n, a, r) => `यह वेबसाइट ${n}${a ? `, ${a}` : ""}${r ? ` — पंजीकरण / NTN: ${r}` : ""} द्वारा संचालित है।`,
    privacyBiz: (n, a) => `इस दुकान का डेटा नियंत्रक ${n}${a ? `, ${a}` : ""} है।`,
  },
  ar: {
    back: "← العودة إلى المتجر", questions: "أسئلة؟", contact: "تواصل مع خدمة العملاء عبر الدردشة المباشرة في التطبيق.",
    openChat: "فتح الدردشة المباشرة", who: "من يدير sheinmart؟", operatedBy: "يديره", reg: "التسجيل / NTN",
    termsBiz: (n, a, r) => `يدير هذا الموقع ${n}${a ? `، ${a}` : ""}${r ? ` — التسجيل / NTN: ${r}` : ""}.`,
    privacyBiz: (n, a) => `المتحكم في بيانات هذا المتجر هو ${n}${a ? `، ${a}` : ""}.`,
  },
};

function InfoPage({ page, onBack, onGoSupport }: { page: InfoPageId; onBack: () => void; onGoSupport: () => void }) {
  const { lang } = useUi();
  const info = INFO_PAGES[lang][page];
  const iu = INFO_UI[lang];
  // Business identity (Admin → Settings → Business Details): shown only
  // when the Admin has filled in real details; all start empty, so
  // nothing invented ever appears on these pages.
  const bizQ = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings({}) });
  const bizName = (bizQ.data?.businessName ?? "").trim();
  const bizAddress = (bizQ.data?.businessAddress ?? "").trim();
  const bizRegNo = (bizQ.data?.businessRegNo ?? "").trim();
  const hasBiz = bizName !== "" || bizAddress !== "" || bizRegNo !== "";
  return (
    <div className="mx-auto max-w-2xl px-1 py-2">
      <button type="button" onClick={onBack} className="font-semibold text-[var(--accent)]">{iu.back}</button>
      <h1 className="mt-3 text-xl font-bold text-[var(--text)]">{info.title}</h1>
      {page === "terms" && bizName !== "" && (
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{iu.termsBiz(bizName, bizAddress, bizRegNo)}</p>
      )}
      {page === "privacy" && bizName !== "" && (
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{iu.privacyBiz(bizName, bizAddress)}</p>
      )}
      <div className="mt-4 space-y-4">
        {info.sections.map((s) => (
          <section key={s.heading} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="font-bold text-[var(--text)]">{s.heading}</h2>
            {s.body.map((p) => (
              <p key={p} className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{p}</p>
            ))}
          </section>
        ))}
        {page === "about" && hasBiz && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="font-bold text-[var(--text)]">{iu.who}</h2>
            {bizName !== "" && (<p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{iu.operatedBy} {bizName}</p>)}
            {bizAddress !== "" && (<p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{bizAddress}</p>)}
            {bizRegNo !== "" && (<p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{iu.reg}: {bizRegNo}</p>)}
          </section>
        )}
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="font-bold text-[var(--text)]">{iu.questions}</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{iu.contact}</p>
          <button type="button" onClick={onGoSupport} className="mt-3 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--accent-ink)]">{iu.openChat}</button>
        </section>
      </div>
    </div>
  );
}

/* ---------------------------------- App ----------------------------------- */

export function App() {
  const queryClient = useQueryClient();
  // Restored tab from the last visit (see readStoredTab): a refresh
  // lands back on the same footer tab instead of the home page.
  const [storedTab] = useState(readStoredTab);
  const [view, setView] = useState<View>(storedTab?.view ?? "shop");
  const viewRef = useRef(view);
  viewRef.current = view;
  // Support return view (2026-11-07): Customer Support is opened from
  // all over the app (seller dashboard, admin, account, shop...). A
  // browser/system back press from Support must return to the view it
  // was opened from — a seller pressing back after opening Support from
  // the seller dashboard expects the dashboard back, not the shop.
  // goSupport()/goSupportChat() record the current view here; the
  // back-guard handlers below read it. Cleared whenever the view leaves
  // Support, so it never goes stale.
  const supportReturnRef = useRef<View | null>(null);
  useEffect(() => {
    if (view !== "support") supportReturnRef.current = null;
  }, [view]);
  // Where a back press from the current view should land: Support
  // returns to the view it was opened from; every other non-shop view
  // returns home (Shop), as before. Pure read — both popstate handlers
  // below call it for the same press, so it must not consume the return.
  const resolveBackTarget = (): View => {
    if (viewRef.current === "support" && supportReturnRef.current && supportReturnRef.current !== "support") {
      return supportReturnRef.current;
    }
    return "shop";
  };
  // Back guard (all pages): while the visitor is on ANY page other
  // than the home page (Shop), a browser/system back press must land
  // on the home page (Shop), not navigate away from the site.
  // Entering a non-shop view pushes a history marker; popping it (the
  // back press) switches the view home instead of leaving. Markers are
  // deliberately NOT consumed when leaving a page through the UI: a
  // cleanup-time history.back() would race the next view's marker
  // (the new view pushes before the queued pop fires) and bounce the
  // visitor home. Leftover markers sit below the home entry, so a back
  // press from the home page itself still exits normally.
  useEffect(() => {
    if (view === "shop") return;
    window.history.pushState({ shopGuard: true }, "");
    const onPop = () => {
      if (viewRef.current !== "shop") {
        setView(resolveBackTarget());
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
    };
  }, [view]);
  const [infoPage, setInfoPage] = useState<InfoPageId>("about");
  // Bumped ONLY by goSupportChat() — the entry points whose explicit
  // purpose is opening the chat itself (Forgot Password "Open Live
  // Chat", the deposit-page and verification "Contact Customer Service"
  // buttons). LiveChat watches it and, once the thread has loaded,
  // scrolls itself into view and focuses the message input.
  const [chatFocusSignal, setChatFocusSignal] = useState(0);
  // Support landing intent: the general Support / Customer Service
  // entry (bottom nav, drawer, footer) opens the Customer Support
  // OVERVIEW first (all services visible); only explicit chat buttons
  // start inside the chat. supportVisit remounts SupportView on every
  // entry so the landing intent is always honoured.
  const [supportVisit, setSupportVisit] = useState(0);
  const [supportStartInChat, setSupportStartInChat] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // PWA install: the browser fires beforeinstallprompt when the store is
  // installable (manifest + service worker). We save the event so the
  // hamburger menu can show a real "Install App" button that triggers it.
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const [convertIntentUserId, setConvertIntentUserId] = useState<number | null>(null);
  // Drawer Categories section: collapsed by default, expands on tap.
  const [drawerCatsOpen, setDrawerCatsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  // Professional compact-on-scroll header (user's rule, 2026-10-28):
  // At the very top the header is full-size; once the visitor scrolls
  // down past ~140px it compacts to a single slim row so more of the
  // page is visible. It expands again ONLY when scrolled back to near
  // the top (<30px) — never on a small upward scroll mid-page (that
  // immediate re-expand was the old "ajeeb movement"). The wide
  // hysteresis gap (30–140px) means it toggles at most twice per
  // scroll journey, so there is no flicker.
  // The compact switch is a plain DOM class toggle on the header
  // element — deliberately NOT React state. The old state version
  // re-rendered the whole app (including the 270-card product grid)
  // on every toggle, and the height state re-rendered it again via
  // context; on phones that showed up as a stutter exactly when
  // scrolling crossed the thresholds. Now scrolling does zero React
  // work: the .compact class drives the slim sizes via theme.css,
  // and the sticky category bar reads the --header-h CSS variable
  // (kept current by the ResizeObserver below) instead of state.
  // NO transition on the header row, its buttons, or the category
  // bar's top offset: animating padding/font-size/top while scrolling
  // forces a layout pass every frame, which made the bar lag and
  // stutter on phones. The compact switch snaps instantly.
  const headerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    let compact = false;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const y = window.scrollY;
        const el = headerRef.current;
        if (!compact && y > 140) { compact = true; el?.classList.add("compact"); }
        else if (compact && y < 30) { compact = false; el?.classList.remove("compact"); }
        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // PWA install + service worker: register the worker once, and capture
  // the browser's install prompt so the hamburger menu can offer it.
  // The prompt only fires when the store is installable (manifest +
  // worker + icons); until then the menu simply shows no Install row.
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallPrompt(e as any); };
    const onInstalled = () => { setIsInstalled(true); setInstallPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (window.matchMedia("(display-mode: standalone)").matches) setIsInstalled(true);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const h = Math.round(el.offsetHeight);
      // Shared with CSS (sticky category bar offset, chat scroll
      // margins, the notification panel's mobile position) so they
      // track the header's real height at every width — the header
      // wraps taller on small phones.
      document.documentElement.style.setProperty("--header-h", `${h}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [shopCategory, setShopCategory] = useState("All");
  const [sellerTab, setSellerTab] = useState<SellerTab>(storedTab?.sellerTab ?? "home");
  // Save the tab on every switch so a refresh restores it. Checkout
  // saves as Cart (the cart itself survives server-side); info and
  // external pages leave the last tab untouched, so a refresh from
  // one of those returns to the tab the visitor came from. (Placed
  // after the sellerTab declaration on purpose: the dependency array
  // reads sellerTab, which must already be declared.)
  useEffect(() => {
    try {
      if (view === "checkout") localStorage.setItem(VIEW_KEY, JSON.stringify({ view: "cart" }));
      else if ((RESTORABLE_VIEWS as string[]).includes(view)) {
        localStorage.setItem(VIEW_KEY, JSON.stringify({ view, sellerTab: view === "seller" ? sellerTab : undefined }));
      }
    } catch {
      /* private mode — the tab just won't survive a refresh */
    }
  }, [view, sellerTab]);
  const [sellerKey, setSellerKey] = useState(0);
  const [approvedToast, setApprovedToast] = useState(false);
  const [user, setUser] = useState<User>(() => loadSession());
  const [lang, setLang] = useState<Lang>(() => {
    if (typeof localStorage === "undefined") return "en";
    const saved = localStorage.getItem(LANG_KEY);
    return saved === "hi" || saved === "ar" ? saved : "en";
  });
  const [currency, setCurrency] = useState<Currency>(() => {
    if (typeof localStorage === "undefined") return "INR";
    const saved = localStorage.getItem(CURRENCY_KEY);
    return saved === "USD" || saved === "USDT" ? saved : "INR";
  });
  const [theme, setTheme] = useState<ThemeMode>(() =>
    typeof localStorage !== "undefined" && localStorage.getItem(THEME_KEY) === "dark"
      ? "dark"
      : "light",
  );

  // Apply the saved theme choice to the whole app (shop, dashboards,
  // wallet, support, admin, forms) via the CSS variables in theme.css.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  // Storefront-theme preview override (Admin → Theme & Design →
  // Preview): this browser only (localStorage), so previewing Fresh
  // Market never changes the public site. "fresh" or null.
  const [themePreview, setThemePreview] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PREVIEW_KEY);
    } catch {
      return null;
    }
  });
  const applyThemePreview = (t: string | null) => {
    setThemePreview(t);
    try {
      if (t) localStorage.setItem(PREVIEW_KEY, t);
      else localStorage.removeItem(PREVIEW_KEY);
    } catch {
      /* private mode — preview still works for this session */
    }
  };

  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => api.getSettings({}),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    initialDataUpdatedAt: 0,
    initialData: () => { try { const raw = localStorage.getItem("sheinmart-settings-cache-v1"); return raw ? JSON.parse(raw) : undefined; } catch { return undefined; } },
  });
  useEffect(() => {
    if (settings.data) { try { localStorage.setItem("sheinmart-settings-cache-v1", JSON.stringify(settings.data)); } catch {} }
  }, [settings.data]);
  // Admin-controlled settings (language/currency switches, deposit
  // address + ON/OFF, theme & design, store contacts) must reach the
  // visitor side without a hard refresh: re-read them every time the
  // app returns to a visitor-facing view (leaving the Admin Panel,
  // opening the shop / seller / support / account), so a change the
  // Admin just saved is what the visitor side renders.
  // Login-session transition: once the backend reports sessionsEnabled,
  // a stored account WITHOUT a token is a pre-session login (or a login
  // from an older backend) — it can no longer call protected actions,
  // so sign it out cleanly instead of letting every action fail. While
  // sessionsEnabled is absent (older backend) legacy logins keep working.
  useEffect(() => {
    if (settings.data?.sessionsEnabled && user && !getSessionToken()) {
      setUser(null);
      localStorage.removeItem(SESSION_KEY);
      clearSessionToken();
      setView("shop");
    }
  }, [settings.data?.sessionsEnabled, user]);
  // Seller approval must land without logout/re-login: refresh the
  // account status on load and every 15s while pending/rejected, and
  // save it so a page refresh also shows the approved dashboard.
  useEffect(() => {
    if (!user || user.role !== "seller" || user.verificationStatus === "approved" || !getSessionToken()) return;
    let stop = false;
    const check = async () => {
      try {
        const fresh = (await api.refreshMySession({}))?.user;
        if (!stop && fresh && fresh.verificationStatus !== user.verificationStatus) {
          const updated = { ...user, verificationStatus: fresh.verificationStatus, mustChangePassword: fresh.mustChangePassword };
          setUser(updated);
          localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
          queryClient.invalidateQueries();
          if (fresh.verificationStatus === "approved") {
            setApprovedToast(true);
            window.setTimeout(() => setApprovedToast(false), 8000);
          }
        }
      } catch { /* retry next tick */ }
    };
    void check();
    const id = window.setInterval(() => { if (!document.hidden) void check(); }, 15000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { stop = true; window.clearInterval(id); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.verificationStatus]);
  const storeName = settings.data?.storeName ?? "sheinmart";
  // Footer Contact Us section (2026-11-04): values come from Admin →
  // Settings; empty until the Admin fills them, never invented.
  const contactEmail = (settings.data?.supportEmail ?? "").trim();
  const contactPhone = (settings.data?.supportPhone ?? "").trim();
  const contactMarkets = (settings.data?.operatingMarkets ?? "").trim();
  const contactBizAddress = (settings.data?.businessAddress ?? "").trim();
  const contactWhatsappRaw = (settings.data?.supportWhatsapp ?? "").trim();
  const contactWhatsappDigits = contactWhatsappRaw.replace(/[^0-9]/g, "").replace(/^00/, "");
  const contactWhatsappIntl = contactWhatsappDigits.length === 11 && contactWhatsappDigits.startsWith("0")
    ? `92${contactWhatsappDigits.slice(1)}`
    : contactWhatsappDigits.length === 10
      ? `91${contactWhatsappDigits}`
      : contactWhatsappDigits;
  const contactSectionOn = settings.data?.contactSectionEnabled ?? true;
  // Admin-set header logo (Admin → Theme & Design → Header Logo):
  // an uploaded image or a pasted image URL; empty = text brand.
  const headerLogoUrl = settings.data?.headerLogoUrl ?? "";
  // Header brand display mode (Admin → Theme & Design): "both" (logo +
  // name, the default), "logo" (logo only; the name shows until a logo
  // is uploaded), "text" (name only).
  const headerBrandMode = settings.data?.headerBrandMode ?? "both";
  const headerLogoShown = headerBrandMode !== "text" && headerLogoUrl !== "";
  const headerNameShown = headerBrandMode !== "logo" || headerLogoUrl === "";
  // Storefront theme: live setting (Admin → Theme & Design, default
  // "premium"), with the admin's preview override winning in this
  // browser only. Unknown values fall back to Premium. The fresh class
  // is kept off the Admin Panel itself, so its appearance never changes.
  const liveTheme = settings.data?.storefrontTheme ?? "premium";
  const effectiveTheme = themePreview ?? liveTheme;
  const storefrontThemeClass = effectiveTheme === "fresh" && view !== "admin" ? " theme-fresh" : "";
  // Admin-chosen store design (settings): colour scheme recolours the
  // whole store for everyone; layout design rearranges the chrome.
  const colorScheme = settings.data?.colorScheme ?? "navy";
  const layoutDesign = settings.data?.layoutDesign ?? "classic";
  // "wide" layout: a wider storefront container on laptops and large screens.
  const containerW = view === "admin" ? "max-w-6xl lg:max-w-[1500px] 2xl:max-w-[1720px]" : layoutDesign === "wide" ? "max-w-7xl 2xl:max-w-[1600px]" : "max-w-6xl xl:max-w-7xl 2xl:max-w-[1440px]";
  useEffect(() => {
    document.documentElement.dataset.scheme = colorScheme;
  }, [colorScheme]);
  // Every navigation (and the first load) starts at the top of the page.
  // As a single-page app, view switches used to keep the previous scroll
  // position, so a newly opened view could start halfway down the page.
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
  }, [view, sellerTab]);
  const [shopSearch, setShopSearch] = useState("");
  // Bottom-nav Filter tab signal (2026-10-31): each tap bumps this and
  // ShopView scrolls to the catalog filter bar + flashes it gold.
  // Filter panel (2026-11-06): Filter now opens a real panel (sort +
  // price range + category) instead of only scrolling to the catalog
  // bar. State lives here so the bottom-nav Filter tab can open it.
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortMode, setSortMode] = useState<"featured" | "priceAsc" | "priceDesc" | "discount">("featured");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const activeFilterCount =
    (sortMode !== "featured" ? 1 : 0) +
    (priceMin.trim() !== "" || priceMax.trim() !== "" ? 1 : 0) +
    (shopCategory !== "All" ? 1 : 0);
  // Back-to-top arrow (2026-10-31): appears once the visitor has
  // scrolled down, like other platforms; tap scrolls smoothly to top.
  const [showBackToTop, setShowBackToTop] = useState(false);
  // Bottom navs auto-hide (2026-11-06): the floating Shop/Cart/Filter
  // bars cover product names, prices and buttons while scrolling, so
  // they slide away on scroll-down and return on scroll-up, like other
  // platforms. State changes only on direction flips, never per frame.
  const [navHidden, setNavHidden] = useState(false);
  useEffect(() => {
    let raf = 0;
    let lastY = window.scrollY;
    let hidden = false;
    const update = () => {
      const y = window.scrollY;
      setShowBackToTop(y > 600);
      if (y > lastY && y > 140 && !hidden) { hidden = true; setNavHidden(true); }
      else if (y < lastY && hidden) { hidden = false; setNavHidden(false); }
      lastY = y;
    };
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Language & Prices switches (Admin → Settings): pickers show only
  // what is ON. English is always ON. If the visitor's selected language
  // / currency has been switched OFF by the Admin, the effective value
  // falls back automatically — language to English, currency to INR or
  // the first currency still ON — with no error anywhere.
  const enabledLangs = useMemo<Lang[]>(() => {
    const list: Lang[] = ["en"];
    if (settings.data?.langHindiEnabled ?? true) list.push("hi");
    if (settings.data?.langArabicEnabled ?? true) list.push("ar");
    return list;
  }, [settings.data]);
  const enabledCurrencies = useMemo<Currency[]>(() => {
    const list: Currency[] = [];
    if (settings.data?.currencyInrEnabled ?? true) list.push("INR");
    if (settings.data?.currencyUsdEnabled ?? true) list.push("USD");
    if (settings.data?.currencyUsdtEnabled ?? true) list.push("USDT");
    // Server refuses an all-OFF set, but never render a currency-less app.
    return list.length > 0 ? list : ["INR"];
  }, [settings.data]);
  const effectiveLang: Lang = enabledLangs.includes(lang) ? lang : "en";
  const effectiveCurrency: Currency = enabledCurrencies.includes(currency)
    ? currency
    : (enabledCurrencies[0] ?? "INR");

  // Arabic reads right-to-left: flip the whole page direction with the
  // language, and back again for English/Hindi.
  useEffect(() => {
    document.documentElement.dir = effectiveLang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = effectiveLang;
  }, [effectiveLang]);

  const ui = useMemo<Ui>(
    () => ({
      lang: effectiveLang,
      currency: effectiveCurrency,
      enabledLangs,
      enabledCurrencies,
      t: (key) => tr(effectiveLang, key),
      fmt: (n) => formatMoney(n, effectiveCurrency),
      fmtExact: (n) => formatMoneyExact(n, effectiveCurrency),
      layout: layoutDesign,
    }),
    [effectiveLang, effectiveCurrency, enabledLangs, enabledCurrencies, layoutDesign],
  );
  // Admin notification tap: /?admin=orders|wallet lands in Admin Panel.
  useEffect(() => {
    try { if (new URLSearchParams(window.location.search).has("admin") && user?.role === "admin") setView("admin"); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  // Google sign-in return: the backend callback redirects here with a
  // one-time code; exchange it for the user session (or show the error).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("google_code");
    const err = params.get("google_error");
    if (!code && !err) return;
    window.history.replaceState({}, "", window.location.pathname);
    if (err) {
      setGoogleError(ui.t("auth.googleFailed"));
      setView("account");
      return;
    }
    if (code) {
      setGoogleSigningIn(true);
      api.completeGoogleLogin({ code }).then((r: any) => {
        if (r?.ok && r.user) handleAuth(r.user, r.token);
        else {
          setGoogleError(r?.error ?? ui.t("auth.googleFailed"));
          setView("account");
        }
      }).catch(() => {
        setGoogleError(ui.t("auth.googleFailed"));
        setView("account");
      }).finally(() => setGoogleSigningIn(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back-button rescue: the shop unmounts when the visitor leaves it
  // (cart, sign-in prompt) while a product-detail history entry is
  // still on the stack. A back press then returns to the shop grid
  // instead of leaving the visitor stuck on the other view. ShopView
  // itself owns detail open/close while the shop is shown.
  useEffect(() => {
    if (view === "shop") return;
    const onPop = () => { setView(resolveBackTarget()); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [view]);

  // One-time setup actions (seedCatalog, ensureIndiaCatalog,
  // ensurePasswordHashes, seedExternalProducts) were auto-called on every
  // first app load. Removed 2026-10-29: setup is done, and the
  // ensureIndiaCatalog call reverted admin edits to starter products on
  // ordinary visitor traffic. No admin-button call to these existed.

  const cart = useQuery({
    queryKey: ["cart", user?.id],
    queryFn: () => api.getCart({ buyerId: user!.id }),
    enabled: !!user && user.role === "buyer",
  });
  const cartCount = cart.data?.items.reduce((s, it) => s + it.qty, 0) ?? 0;

  const sellerNotifs = useQuery({
    queryKey: ["seller-notifications", user?.id],
    queryFn: () => api.listSellerNotifications({ sellerId: user!.id }),
    enabled: !!user && user.role === "seller",
    refetchInterval: 120000, refetchIntervalInBackground: false,
  });
  const sellerUnread = sellerNotifs.data?.unreadCount ?? 0;
  const headerPlanQ = useQuery({ queryKey: ["seller-plan", user?.id], queryFn: () => api.getSellerPlan({ sellerId: user!.id }), enabled: !!user && user.role === "seller" });
  const headerPlan = headerPlanQ.data ?? null;
  const headerTheme = planTheme(headerPlan?.planId);
  const markSellerSeen = useMutation({
    mutationFn: () => api.markSellerNotificationsSeen({ sellerId: user!.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["seller-notifications"] }),
  });
  // Wallet dot (bottom nav): unread wallet-credit events for the
  // seller. Same cache key the SellerView reads, so both navs agree.
  const walletUnreadQ = useQuery({
    queryKey: ["wallet-unread", user?.id],
    queryFn: () => api.getWalletUnread({ sellerId: user!.id }),
    enabled: !!user && user.role === "seller",
    refetchInterval: 120000, refetchIntervalInBackground: false,
  });
  const walletUnread = walletUnreadQ.data?.unreadCount ?? 0;

  // Seller tab dot: orders awaiting shipment (Pending/Confirmed).
  // Reuses the SellerView dashboard query key, so both navs agree and
  // no new backend action exists. Distinct from the bell: the bell is
  // unread order NEWS (clears on read); this is pending ACTION
  // (clears when the order ships).
  const sellerDashQ = useQuery({
    queryKey: ["seller-dashboard", user?.id],
    queryFn: () => api.sellerDashboard({ sellerId: user!.id }),
    enabled: !!user && user.role === "seller",
    refetchInterval: 60000, refetchIntervalInBackground: false,
  });
  const sellerPending = sellerDashQ.data?.pendingShipment ?? 0;

  // Bottom / desktop navigation: Products / Wallet / Seller are
  // seller-only. Buyers get Shop, Cart, Filter and Orders tabs here
  // (Cart moved out of the header and the drawer; Orders also out of
  // the drawer); guests and admins get Shop, Cart and Filter (2026-10-31:
  // the owner overrode the old Cart-in-drawer-only choice).
  // Support and Account are NOT footer tabs: they live in the drawer
  // (Customer Support, My Account) and the header account button, so
  // the footer chat dot went away with the Support tab.
  type NavItem = {
    key: string;
    label: string;
    icon: ReactNode;
    view?: View;
    sellerTab?: SellerTab;
    isNew?: boolean;
  };
  // Seller navigation order (owner's settled choice): Shop first,
  // then Products, then Wallet / Seller / Support / Account. Shop is
  // where sellers browse the catalog and add products to their own
  // store; the Products tab shows only the seller's added products,
  // with Remove. Buyers instead see Shop, Cart, Support, Account.
    const navIconCls = "h-5 w-5 shrink-0";
  const iconShop = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M9 21v-6h6v6" /></svg>);
  const iconProducts = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></svg>);
  const iconWallet = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><rect x="3" y="6" width="18" height="14" rx="2" /><path d="M3 10h18" /><path d="M16 15h2" /></svg>);
  const iconStore = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M4 8 5.5 3h13L20 8" /><path d="M4 8v12h16V8" /><path d="M9 20v-5h6v5" /></svg>);
  const iconChat = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3.1-.4-4.4-1.2L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z" /><path d="M8 11.5h8" /><path d="M8 8.5h5" /></svg>);
  const iconUser = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg>);
  const iconGear = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><circle cx="12" cy="12" r="3.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 5l2.1 2.1M16.9 16.9 19 19M19 5l-2.1 2.1M7.1 16.9 5 19" /></svg>);
  // New footer Cart icon: a shopping bag (replaces the old 🛒 emoji).
  const iconBag = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M5.5 8h13l-1.1 12.2a2 2 0 0 1-2 1.8H8.6a2 2 0 0 1-2-1.8L5.5 8Z" /><path d="M8.5 10.5V6.8a3.5 3.5 0 0 1 7 0v3.7" /></svg>);
  // Footer Filter icon: a funnel — original line art in the same style.
  const iconFilter = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M4 6h16" /><path d="M7 12h10" /><path d="M10 18h4" /></svg>);
  // Orders tab icon: clipboard with a check — original line art in the
  // same stroke style as the other footer icons (no emoji).
  const iconOrders = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><rect x="5" y="4.5" width="14" height="17" rx="2" /><path d="M9 4.5a2 2 0 0 1 6 0" /><path d="M9 13.5l2.2 2.2 4.3-4.7" /></svg>);
  // Drawer icons: professional outline style — the same 24×24 stroke
  // language top shops (Amazon / Shopify style) use: clean line art,
  // no emojis. Drawn here as original paths matching the footer set.
  const dHome = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10.5V20h13v-9.5" /></svg>);
  const dBell = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M18 9a6 6 0 1 0-12 0c0 5.5-2 6.5-2 6.5h16S18 14.5 18 9Z" /><path d="M10 19.5a2 2 0 0 0 4 0" /></svg>);
  const dBox = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M21 8.5 12 3.5 3 8.5v7l9 5 9-5v-7Z" /><path d="M3.5 8.5 12 13l8.5-4.5" /><path d="M12 13v7.5" /></svg>);
  // Drawer bag icon (Categories row): original line art in the same
  // stroke style as the other drawer icons (no emoji).
  const dBag = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={navIconCls}><path d="M5.5 8h13l-1.2 12.5H6.7L5.5 8Z" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10" /></svg>);
  // Drawer row style (preview design 2026-10-28): tall rounded rows,
  // icon + label, generous tap height. Active Home gets the soft tint
  // plus the gold left bar from the preview.
  const drawerRowCls = "relative flex items-center gap-3 rounded-xl px-3 py-3.5 text-left text-[15px] font-semibold hover:bg-[var(--surface-alt)]";
  const drawerHomeActive = user?.role === "seller" ? (view === "seller" && sellerTab === "home") : (view === "shop" && shopCategory === "All");
  // Day/night toggle icons: clean line-art sun/moon (no emoji).
  const iconSun = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12h2.5M19 12h2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" /></svg>);
  const iconMoon = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>);
  // Header Customer Support headset (2026-10-31): original line-art in
  // the codebase's stroke style — headband, two ear cups, mic boom +
  // mic dot. No site's icon file copied.
  const iconHeadset = (<svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0"><path d="M4 14a8 8 0 0 1 16 0" /><rect x="2.5" y="13.5" width="4" height="6" rx="2" /><rect x="17.5" y="13.5" width="4" height="6" rx="2" /><path d="M19.5 19.5v.5a3.5 3.5 0 0 1-3.5 3.5H14" /><circle cx="13" cy="23" r="1" fill="currentColor" stroke="none" /></svg>);
const NAV: NavItem[] =
    user?.role === "seller"
      ? [
          { key: "shop", view: "shop", label: ui.t("nav.shop"), icon: iconShop },
          { key: "products", sellerTab: "products", label: ui.t("nav.products"), icon: iconProducts },
          { key: "wallet", sellerTab: "wallet", label: ui.t("nav.wallet"), icon: iconWallet },
          { key: "seller", sellerTab: "home", label: ui.t("nav.seller"), icon: iconStore },
        ]
      : user?.role === "buyer"
        ? [
            // Buyers: Cart and My Orders live in the footer (moved
            // out of the header; My Orders also out of the drawer);
            // seller signup still lives on the Account page:
            // Register → "Apply as seller".
            { key: "shop", view: "shop", label: ui.t("nav.shop"), icon: iconShop },
            { key: "cart", view: "cart", label: ui.t("nav.cart"), icon: iconBag },
            { key: "filter", label: ui.t("nav.filter"), icon: iconFilter },
            { key: "orders", view: "orders", label: ui.t("menu.orders"), icon: iconOrders },
          ]
        : [
            // Guests and admins (2026-10-31): Shop + Cart + Filter in
            // the footer. Support and Account still live in the drawer
            // (and the header button), not as footer tabs. The Cart tab
            // opens the cart page; guests see its sign-in empty state.
            { key: "shop", view: "shop", label: ui.t("nav.shop"), icon: iconShop },
            { key: "cart", view: "cart", label: ui.t("nav.cart"), icon: iconBag },
            { key: "filter", label: ui.t("nav.filter"), icon: iconFilter },
          ];
  // General Support / Customer Service entry: land on the Customer
  // Support overview page first — Live Chat card, WhatsApp, Email,
  // FAQ and ticket — so every service is visible. The chat itself
  // opens only from the overview's "Open Chat" button.
  function goSupport() {
    if (view !== "support") supportReturnRef.current = view;
    setSupportStartInChat(false);
    setSupportVisit((v) => v + 1);
    setView("support");
    setDrawerOpen(false);
  }
  function goInfo(page: InfoPageId) {
    setInfoPage(page);
    setView("info");
  }
  // Explicit chat entry points (a button whose purpose IS the chat):
  // these still open the dedicated chat view directly.
  function goSupportChat() {
    if (view !== "support") supportReturnRef.current = view;
    setSupportStartInChat(true);
    setChatFocusSignal((n) => n + 1);
    setSupportVisit((v) => v + 1);
    setView("support");
    setDrawerOpen(false);
  }
  function navGo(n: NavItem) {
    if (n.sellerTab) goSellerTab(n.sellerTab);
    else if (n.key === "filter") goFilter();
    else if (n.view === "support") goSupport();
    else if (n.view) setView(n.view);
  }
  function navCurrent(n: NavItem): boolean {
    if (n.sellerTab) return view === "seller" && sellerTab === n.sellerTab;
    return view === n.view;
  }
  // Bottom-nav Filter tab (2026-11-06): opens the real filter panel
  // (sort + price range + category). From any view it returns to the
  // shop first.
  function goFilter() {
    setView("shop");
    setFilterOpen(true);
  }
  // Desktop top nav: Collections jumps to the homepage collection
  // section (resetting any filter first, like the hero button).
  function goCollectionsTop() {
    setView("shop");
    setShopCategory("All");
    setShopSearch("");
    window.setTimeout(
      () => document.getElementById("shop-collections")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      120,
    );
  }
  // Topnav scroll-spy (user report 2026-10-29: the header Categories
  // pill never showed the navy active box). While the Shop-by-collection
  // section is on screen, Categories carries the active box and Shop
  // does not; otherwise Shop stays active. Exactly one pill is active.
  // A scroll listener (rAF-throttled, like the header compact logic)
  // re-checks on every scroll, so sections rendered after data loads
  // are picked up without any retry timer.
  const [collectionsInView, setCollectionsInView] = useState(false);
  useEffect(() => {
    if (view !== "shop") { setCollectionsInView(false); return; }
    let raf = 0;
    const update = () => {
      const el = document.getElementById("shop-collections");
      if (!el) { setCollectionsInView(false); return; }
      const r = el.getBoundingClientRect();
      const h = window.innerHeight;
      setCollectionsInView(r.top < h * 0.5 && r.bottom > h * 0.25);
    };
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [view]);

  const [googleError, setGoogleError] = useState<string | null>(null);
  // Visible "signing in" state while the one-time Google code is
  // exchanged: without it a slow backend (cold start) looks like a
  // stuck blank page, which is exactly what was reported.
  const [googleSigningIn, setGoogleSigningIn] = useState(false);
  function handleAuth(u: NonNullable<User>, token?: string) {
    // Save the session token BEFORE setUser: the token-less restore
    // rule below would otherwise sign a fresh login straight back out.
    // token omitted = a local account update, not a login — the stored
    // token is left untouched.
    if (token) setSessionToken(token);
    setUser(u);
    localStorage.setItem(SESSION_KEY, JSON.stringify(u));
    applyCountryCurrency(u.country, u.role);
    queryClient.invalidateQueries();
    if (u.role === "seller") { setSellerTab("home"); setSellerKey((k) => k + 1); setView("seller"); }
    else if (u.role === "admin") setView("admin");
    else setView("shop");
  }
  function handleUserUpdated(u: NonNullable<User>) {
    setUser(u);
    localStorage.setItem(SESSION_KEY, JSON.stringify(u));
    queryClient.invalidateQueries();
  }
  function handleSignOut() {
    // Best-effort: revoke the server session, then clear local state
    // regardless of whether the call succeeds.
    api.logout({}).catch(() => {});
    clearSessionToken();
    setUser(null);
    setConvertIntentUserId(null);
    localStorage.removeItem(SESSION_KEY);
    // Forget the saved tab too, so a signed-out refresh lands on the
    // home page instead of a members-only tab's sign-in prompt.
    localStorage.removeItem(VIEW_KEY);
    queryClient.invalidateQueries();
    setView("shop");
  }
  function changeLang(l: Lang) {
    setLang(l);
    localStorage.setItem(LANG_KEY, l);
  }
  function changeCurrency(c: Currency) {
    setCurrency(c);
    localStorage.setItem(CURRENCY_KEY, c);
  }
  function changeTheme(next: ThemeMode) {
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
  }
  // Auto currency from the signed-in account's country (user request
  // 2026-10-28): buyer/seller accounts from India see INR, every other
  // country sees USD — automatically, with no manual switch needed.
  // It applies ONLY when this browser has no saved currency choice
  // yet (no CURRENCY_KEY), so a manual pick always wins afterwards
  // and the Language & Currency pickers stay exactly as they are.
  // Admin accounts are skipped, and a target currency switched OFF
  // in Admin → Language & Prices is never forced on.
  function applyCountryCurrency(country: string | null | undefined, role: string | undefined) {
    if (role !== "buyer" && role !== "seller") return;
    if (!country || country === "Not set") return;
    if (typeof localStorage === "undefined") return;
    if (localStorage.getItem(CURRENCY_KEY)) return;
    const target: Currency = country === "India" ? "INR" : "USD";
    const s = settings.data;
    if (s && (target === "INR" ? !s.currencyInrEnabled : !s.currencyUsdEnabled)) return;
    setCurrency(target);
    localStorage.setItem(CURRENCY_KEY, target);
  }
  // Already signed in from a saved session: apply once on load.
  useEffect(() => {
    if (user) applyCountryCurrency(user.country, user.role);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  // Categories collapse whenever the drawer closes (X, backdrop,
  // Escape, or any navigation), so every fresh open starts collapsed
  // like the first time (user request 2026-10-28). One effect covers
  // all close paths, so no close call site can forget the reset.
  useEffect(() => {
    if (!drawerOpen) setDrawerCatsOpen(false);
  }, [drawerOpen]);

  function goShopCategory(c: string) {
    setShopCategory(c);
    setView("shop");
    setDrawerOpen(false);
    // Drawer category picks land on the catalog section with its top
    // visible — the same scroll the catalog chips use (120 ms tick so
    // the category change re-renders first). "All" (Home / All
    // Products) keeps its existing no-scroll behaviour.
    if (c !== "All") window.setTimeout(scrollCatalogToTop, 120);
  }
  function goSellerTab(tab: SellerTab) {
    setSellerTab(tab);
    setSellerKey((k) => k + 1);
    setView("seller");
    setDrawerOpen(false);
  }
  function goView(v: View) {
    if (v === "support") { goSupport(); return; }
    setView(v);
    setDrawerOpen(false);
  }
  // Become a Seller routing (buyer → seller shift, 2026-10-28):
  // guests land on the sign-in/register page exactly as before;
  // buyers land on the Account page with the seller application form
  // opened in shift mode (same email/phone, remaining info only);
  // sellers go to their dashboard; admins go to their Account page
  // (no seller signup is offered to admins anywhere).
  function goBecomeSeller() {
    if (!user) { setView("account"); return; }
    if (user.role === "seller") { goSellerTab("home"); return; }
    if (user.role === "buyer") { setConvertIntentUserId(user.id); setView("account"); return; }
    setView("account");
  }

  return (
    <UiContext.Provider value={ui}>
      <div className={`min-h-screen bg-[var(--bg)] text-[var(--text)]${storefrontThemeClass}`}>
        {themePreview === "fresh" && liveTheme !== "fresh" && view !== "admin" && (
          <div className="flex flex-wrap items-center justify-center gap-2 bg-[var(--accent)] px-3 py-2 text-center text-sm font-semibold text-[var(--accent-ink)]">
            <span>{ui.t("theme.previewBanner")}</span>
            <button type="button" onClick={() => applyThemePreview(null)} className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-bold text-[var(--text)]">
              {ui.t("theme.previewExit")}
            </button>
            <button type="button" onClick={() => setView("admin")} className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-bold text-[var(--text)]">
              {ui.t("theme.storeBtn")}
            </button>
          </div>
        )}
        {approvedToast && (
          <div role="status" className="fixed inset-x-3 top-3 z-[90] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-emerald-600 px-4 py-3.5 text-white shadow-2xl">
            <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 text-lg font-bold">✓</span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold">Congratulations! Your seller account is approved</p>
              <p className="text-xs text-white/85">Your store is now open — welcome to sheinmart.</p>
            </div>
            <button type="button" aria-label="Dismiss" onClick={() => setApprovedToast(false)} className="shrink-0 rounded-full px-2 py-1 text-lg leading-none text-white/90">×</button>
          </div>
        )}
        {googleSigningIn && (
          <div role="status" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-[var(--bg)] px-6 text-center">
            <div aria-hidden className="h-10 w-10 animate-spin rounded-full border-4 border-[var(--accent)] border-t-transparent" />
            <p className="text-base font-bold text-[var(--text)]">{ui.t("auth.googleSigningIn")}</p>
            <p className="text-sm text-[var(--dim)]">{ui.t("auth.googleSigningInSub")}</p>
          </div>
        )}
        <header ref={headerRef} className="site-header sticky top-0 z-40 border-b-2 border-[var(--gold)] bg-[var(--bg)] shadow-[0_1px_16px_rgba(15,23,42,0.10)] pt-safe">
          <div className={`hdr-row mx-auto flex ${containerW} flex-nowrap items-center gap-x-1 sm:gap-x-1.5 px-2 sm:px-4 py-2.5`}>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={ui.t("menu.open")}
              aria-expanded={drawerOpen}
              className="hdr-drawer shrink-0 rounded-full bg-[var(--surface-alt)] px-2 sm:px-2.5 leading-none text-[var(--text)] min-h-11 py-0.5 text-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
            >
              ☰
            </button>
            <button
              type="button"
              onClick={() => (user?.role === "seller" ? goSellerTab("home") : setView("shop"))}
              aria-label={`${storeName} home`}
              className="hdr-brand flex min-w-0 flex-1 items-center text-left font-display font-extrabold tracking-tight text-[var(--accent)] text-base sm:text-2xl"
            >
              {headerLogoShown ? (
                <img src={headerLogoUrl} alt="" className="hdr-logo mr-1 h-8 w-8 shrink-0 rounded-xl object-contain sm:mr-1.5 sm:h-10 sm:w-10" />
              ) : null}
              {headerNameShown && <span className="truncate">{storeName}</span>}
              {headerNameShown && !headerLogoShown ? <span className="text-[var(--gold)]">.</span> : null}
            </button>
            {view === "seller" && (
              <span className="ml-2 hidden shrink-0 border-l border-[var(--border)] pl-3 text-sm font-bold text-[var(--dim)] md:block">
                {ui.t("acc.sellerDash")}
              </span>
            )}
            <span className="hdr-tagline ml-2 hidden shrink-0 text-xs font-medium text-[var(--dim)] lg:block">
              {ui.t("header.tagline")}
            </span>
            <div className="hdr-actions ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
              
              {user?.role === "seller" && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => { const next = !notifOpen; setNotifOpen(next); if (next && sellerUnread > 0) { /* keep unread until panel viewed */ } }}
                    aria-label={`${ui.t("notif.bell")}${sellerUnread > 0 ? `, ${sellerUnread} unread` : ""}`}
                    aria-expanded={notifOpen}
                    className="hdr-bell relative rounded-full bg-[var(--surface-alt)] px-2 sm:px-2.5 leading-none min-h-11 py-0.5 text-lg"
                  >
                    🔔
                    {sellerUnread > 0 && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full bg-[var(--alert)] px-1 font-display text-[11px] font-bold text-[var(--alert-ink)]">
                        {sellerUnread > 99 ? "99+" : sellerUnread}
                      </span>
                    )}
                  </button>
                  {notifOpen && (
                    <div className="fixed inset-x-3 top-[calc(var(--header-h,3.5rem)+8px)] z-50 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-96 sm:max-w-[calc(100vw-2rem)] sm:rtl:left-0 sm:rtl:right-auto" role="dialog" aria-label={ui.t("notif.title")}>
                      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-[var(--accent-ink)]">
                        <span aria-hidden>🔔</span>
                        <strong className="flex-1 font-display text-sm">{ui.t("notif.title")}{sellerUnread > 0 ? ` (${sellerUnread})` : ""}</strong>
                        <button type="button" aria-label={ui.t("menu.close")} onClick={() => setNotifOpen(false)} className="rounded px-1.5 py-0.5 text-[var(--accent-ink)]">✕</button>
                      </div>
                      <div className="max-h-80 overflow-y-auto p-2">
                        {(sellerNotifs.data?.notifications ?? []).length === 0 ? (
                          <p className="px-2 py-4 text-center text-sm text-[var(--dim)]">{ui.t("notif.empty")}</p>
                        ) : (
                          (sellerNotifs.data?.notifications ?? []).map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => { setNotifOpen(false); goSellerTab("orders"); }}
                              aria-label={`Open order ${n.orderId}`}
                              className={`mb-1 flex w-full gap-2 rounded-lg px-3 py-2 text-left ${!n.isRead ? "border border-[var(--alert)] bg-[var(--alert-bg)]" : "hover:bg-[var(--surface-alt)]"}`}
                            >
                              <span aria-hidden className="text-lg">📦</span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-bold text-[var(--text)]">{ui.t("notif.newOrder")} — {ui.t("notif.orderWord")} #{n.orderId}</span>
                                <span className="block truncate text-xs text-[var(--dim)]">{n.productName} · {ui.fmt(n.amount)}</span>
                                <span className="block text-[11px] text-[var(--dim)]">{new Date(n.createdAt).toLocaleString()}</span>
                              </span>
                              {!n.isRead && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[var(--alert)]" aria-hidden />}
                            </button>
                          ))
                        )}
                      </div>
                      {sellerUnread > 0 && (
                        <button type="button" onClick={() => markSellerSeen.mutate()} className="w-full border-t border-[var(--border)] px-3 py-2 text-center text-sm font-bold text-[var(--accent)]">
                          {ui.t("notif.markSeen")}
                        </button>
                      )}
                      <button type="button" onClick={() => { setNotifOpen(false); goSellerTab("orders"); }} className="w-full bg-[var(--accent)] px-3 py-2 text-center text-sm font-bold text-[var(--accent-ink)]">
                        {ui.t("sd.tabOrders")} →
                      </button>
                    </div>
                  )}
                </div>
              )}
              {/* Header Cart removed: buyers reach the cart from the
                  footer Cart tab (new bag icon) instead. */}
              <button
                type="button"
                onClick={() => changeTheme(theme === "dark" ? "light" : "dark")}
                aria-label={theme === "dark" ? ui.t("theme.toLight") : ui.t("theme.toDark")}
                aria-pressed={theme === "dark"}
                title={theme === "dark" ? ui.t("theme.light") : ui.t("theme.dark")}
                className="hdr-toggle flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--text)] sm:h-12 sm:w-12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
              >
                {theme === "dark" ? iconSun : iconMoon}
              </button>
              {/* Header Customer Support (2026-10-31): Kogan-style
                  headset button beside the account button. Opens the
                  Customer Support overview — the same destination as
                  the drawer Support row — never a direct chat jump. */}
              <button
                type="button"
                onClick={goSupport}
                aria-label={ui.t("menu.support")}
                title={ui.t("menu.support")}
                className="hdr-support flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--text)] sm:h-12 sm:w-12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
              >
                {iconHeadset}
              </button>
              {user ? (
                user.hasPhotoFile ? (
                  <button
                    type="button"
                    onClick={() => setView("account")}
                    aria-label="My account"
                    title={user.name}
                    className="hdr-user relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
                  >
                    <SellerMediaImage sellerId={user.id} kind="photo" hasFile={user.hasPhotoFile} fallbackText={user.name} className={`h-10 w-10 rounded-full ring-2 sm:h-12 sm:w-12 ${headerTheme.paid ? headerTheme.ring : "ring-[var(--gold)]"}`} />
                    {headerTheme.paid && <span aria-hidden className={`absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full ring-2 ring-[var(--surface)] [&>svg]:h-2.5 [&>svg]:w-2.5 ${headerTheme.chip}`}>{aCrown}</span>}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setView("account")}
                    aria-label="My account"
                    className="hdr-user max-w-[26vw] shrink-0 truncate rounded-lg bg-[var(--accent)] px-3 sm:px-3.5 font-semibold text-[var(--accent-ink)] min-h-11 py-0.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
                  >
                    <span className="flex items-center gap-1.5">{user.name.split(" ")[0]}{headerTheme.paid && <span aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full [&>svg]:h-2.5 [&>svg]:w-2.5 ${headerTheme.chip}`}>{aCrown}</span>}</span>
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => setView("account")}
                  aria-label="Sign in or register"
                  className="hdr-signin flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-sm font-bold text-[var(--accent-ink)] shadow-sm hover:brightness-110 sm:min-h-11 sm:px-5 sm:text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)]"
                >
                  <span className="hidden sm:inline-flex">{iconUser}</span>
                  {ui.t("header.signIn")}
                </button>
              )}
            </div>
          </div>
          {/* Premium desktop top nav (classic layout only; the header's
              own Sign In button serves Account, and Cart lives only in
              the footer Cart tab — this row adds Shop / Collections /
              Seller / Search links, links left, search right-aligned). */}
          {layoutDesign === "classic" && view === "shop" && (
            <nav
              aria-label="Store sections"
              className={`topnav-row mx-auto hidden ${containerW} items-center gap-2 px-3 pb-2.5 sm:px-4 md:flex`}
            >
              <button
                type="button"
                onClick={() => setView("shop")}
                aria-current={view === "shop" && !collectionsInView ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-[15px] font-bold shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${view === "shop" && !collectionsInView ? "bg-[var(--accent)] text-[var(--accent-ink)] ring-2 ring-[var(--gold)]" : "bg-[var(--surface)] text-[var(--accent)] hover:shadow-md"}`}
              >
                {dBag} {ui.t("nav.shop")}
              </button>
              <button
                type="button"
                onClick={goCollectionsTop}
                aria-current={view === "shop" && collectionsInView ? "true" : undefined}
                className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-[15px] font-bold shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${view === "shop" && collectionsInView ? "bg-[var(--accent)] text-[var(--accent-ink)] ring-2 ring-[var(--gold)]" : "bg-[var(--surface)] text-[var(--accent)] hover:shadow-md"}`}
              >
                {aGrid} {ui.t("menu.categories")}
              </button>
              {user?.role !== "admin" && (
              <button
                type="button"
                onClick={() => (user?.role === "seller" ? goSellerTab("home") : goBecomeSeller())}
                aria-current={user?.role === "seller" && view === "seller" ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-[15px] font-bold shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${user?.role === "seller" && view === "seller" ? "bg-[var(--accent)] text-[var(--accent-ink)] ring-2 ring-[var(--gold)]" : "bg-[var(--surface)] text-[var(--accent)] hover:shadow-md"}`}
              >
                {aStore} {user?.role === "seller" ? ui.t("acc.sellerDash") : ui.t("menu.becomeSeller")}
              </button>
              )}
              <span className="flex-1" />
              {view === "shop" && (
              <label className="flex min-w-0 max-w-xs flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 shadow-sm focus-within:ring-2 focus-within:ring-[var(--gold)]">
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-4 w-4 shrink-0 text-[var(--dim)]">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <input
                  value={shopSearch}
                  onChange={(e) => setShopSearch(e.target.value)}
                  onFocus={() => { if (view !== "shop") setView("shop"); }}
                  placeholder={ui.t("shop.searchShort")}
                  aria-label={ui.t("shop.searchShort")}
                  className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
                />
              </label>
              )}
            </nav>
          )}
          {view === "shop" && layoutDesign === "classic" && (
            <div className="px-3 pb-2.5 sm:px-4 md:hidden">
              <div className={`mx-auto ${containerW}`}>
                <label className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 shadow-sm focus-within:ring-2 focus-within:ring-[var(--gold)]">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-4 w-4 shrink-0 text-[var(--dim)]">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    value={shopSearch}
                    onChange={(e) => setShopSearch(e.target.value)}
                    onFocus={() => { if (view !== "shop") setView("shop"); }}
                    placeholder={ui.t("shop.searchPlaceholder")}
                    aria-label={ui.t("shop.searchPlaceholder")}
                    className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
                  />
                </label>
              </div>
            </div>
          )}
          {/* Layout designs 2 & 3 put the product Search in the top
              header itself: Design 2 (Menu) as a compact row under the
              brand row, Design 3 (Top Search) as a big full-width row.
              It drives the same shop search and jumps to the shop. */}
          {view === "shop" && (layoutDesign === "menu" || layoutDesign === "topsearch") && (
            <div className={`border-t border-[var(--border)] px-3 transition-all duration-300 sm:px-4 ${layoutDesign === "topsearch" ? "py-2" : "py-1"}`}>
              <div className={`mx-auto ${containerW}`}>
                <label className="block">
                  <span className="sr-only">Search products</span>
                  <input
                    type="search"
                    value={shopSearch}
                    onChange={(e) => { setShopSearch(e.target.value); if (view !== "shop") setView("shop"); }}
                    placeholder={ui.t("shop.headerSearchPh")}
                    aria-label="Search products from the header"
                    className={`w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] outline-none focus:border-[var(--accent)] ${layoutDesign === "topsearch" ? "px-4 py-2.5 text-base shadow-sm" : "px-3 py-1 text-sm"}`}
                  />
                </label>
              </div>
            </div>
          )}
        </header>

        {/* Hamburger side drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={ui.t("menu.title")}>
            <button
              type="button"
              aria-label={ui.t("menu.close")}
              onClick={() => setDrawerOpen(false)}
              className="absolute inset-0 h-full w-full bg-black/50"
            />
            <aside className="absolute inset-y-0 left-0 flex w-[84vw] max-w-xs flex-col overflow-y-auto bg-[var(--surface)] pb-safe shadow-2xl sm:bottom-3 sm:left-3 sm:top-3 sm:rounded-3xl sm:border sm:border-[var(--border)] rtl:left-auto rtl:right-0 rtl:sm:left-auto rtl:sm:right-3">
              <div className="flex items-center gap-2 px-5 py-4 pt-safe">
                <span className="min-w-0 flex-1 truncate font-display text-[26px] font-extrabold leading-none text-[var(--text)]">
                  {storeName}
                  <span className="text-[var(--gold)]">.</span>
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label={ui.t("menu.close")}
                  className="ml-auto shrink-0 rounded-lg p-2 text-[var(--text)] hover:bg-[var(--surface-alt)]"
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </div>
              <nav aria-label={ui.t("menu.title")} className="flex flex-col gap-1.5 px-3 pb-3 text-[var(--text)]">
                <p className="px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-[0.14em] text-[var(--dim)]">
                  {ui.t("menu.title")}
                </p>
                <button type="button" onClick={() => (user?.role === "seller" ? goSellerTab("home") : goShopCategory("All"))} className={drawerRowCls + (drawerHomeActive ? " bg-[var(--accent-soft)]" : "")}>
                  {drawerHomeActive && <span aria-hidden className={`absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full ${pTheme.bar}`} />}
                  {dHome} <span>{ui.t("menu.home")}</span>
                </button>
                {!isInstalled && (
                  <button type="button" onClick={async () => { if (installPrompt) { const p = installPrompt; setInstallPrompt(null); setDrawerOpen(false); try { await p.prompt(); } catch {} } else { setDrawerOpen(false); setInstallHelp(true); } }} className={drawerRowCls + " border border-[var(--gold)] bg-[var(--accent-soft)]"}>
                    <span aria-hidden className="flex leading-none text-[var(--accent)]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M4 19h16" /></svg></span>
                    <span className="min-w-0 flex-1 text-left"><span className="block text-sm font-bold">{ui.t("menu.installApp")}</span><span className="block text-xs font-medium text-[var(--dim)]">{ui.t("menu.installAppSub")}</span></span>
                  </button>
                )}
                {user?.role === "seller" && sellerUnread > 0 && (
                  <button type="button" onClick={() => goSellerTab("orders")} className="flex items-center gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-bg)] px-3 py-2.5 text-left font-bold text-[var(--text)]">
                    <span aria-hidden className="flex leading-none">{dBell}</span><span className="flex-1 text-sm">{ui.t("notif.newOrder")} ({sellerUnread})</span><span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[10px] font-bold text-[var(--alert-ink)]">{ui.t("notif.live")}</span>
                  </button>
                )}
                {/* Sellers get Shop first, then Products — the same
                    order as the bottom navigation, one entry each (no
                    duplicates). Shop adds products to the seller's
                    store; the Products tab shows only the seller's
                    added products, with Remove. */}
                {user?.role === "seller" ? (
                  <>
                    <button type="button" aria-label={ui.t("nav.shop")} onClick={() => goShopCategory("All")} className={drawerRowCls}>
                      {iconShop} <span>{ui.t("nav.shop")}</span>
                    </button>
                    <button type="button" aria-label={ui.t("nav.products")} onClick={() => goSellerTab("products")} className={drawerRowCls}>
                      {iconProducts} <span>{ui.t("nav.products")}</span>
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => goShopCategory("All")} className={drawerRowCls}>
                    {iconProducts} <span>{ui.t("menu.allProducts")}</span>
                  </button>
                )}
                {/* External products are hidden from visitors (owner's
                    request): no drawer entry, and the section no longer
                    renders on the shop page. Data + Admin management are
                    kept so it can be restored later. */}
                {user?.role !== "seller" && (
                  <>
                    {/* Categories row: same tall row style as the other
                        menu entries (preview design), bag icon + a
                        right chevron that turns down when expanded.
                        Collapsed by default; sub-items align under
                        the row labels. */}
                    <button
                      type="button"
                      onClick={() => setDrawerCatsOpen((o) => !o)}
                      aria-expanded={drawerCatsOpen}
                      className={drawerRowCls}
                    >
                      {dBag}
                      <span className="flex-1">{ui.t("menu.categories")}</span>
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-5 w-5 shrink-0 transition-transform ${drawerCatsOpen ? "rotate-90" : ""}`}><path d="m9 6 6 6-6 6" /></svg>
                    </button>
                    {drawerCatsOpen && CATEGORIES.filter((c) => c !== "All").map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Category ${c}`}
                        onClick={() => goShopCategory(c)}
                        className={`rounded-lg py-2.5 pl-11 pr-3 text-left font-medium hover:bg-[var(--surface-alt)] ${shopCategory === c && view === "shop" ? "text-[var(--accent)]" : ""}`}
                      >
                        {trCategory(effectiveLang, c)}
                      </button>
                    ))}
                  </>
                )}
                <div className="my-2 border-t border-[var(--border)]" />
                {/* Drawer Cart removed: buyers reach the cart from the
                    footer Cart tab instead. Drawer My Orders is also
                    removed for buyers: they reach orders from the
                    footer Orders tab instead. Sellers, admins and
                    guests keep the drawer entry. */}
                {user?.role !== "buyer" && (
                <button
                  type="button"
                  onClick={() => { dismissBadge("drawer-orders"); if (user?.role === "seller") goSellerTab("orders"); else goView("orders"); }}
                  aria-label={user?.role === "seller" ? ui.t("sd.tabOrders") : ui.t("menu.orders")}
                  className="flex items-center gap-3 rounded-xl bg-[var(--accent-soft)] px-3 py-3.5 text-left text-[15px] font-semibold ring-1 ring-[var(--accent)]/40 hover:bg-[var(--surface-alt)]"
                >
                  <span aria-hidden className="flex leading-none">{dBox}</span>
                  <span className="flex-1">{user?.role === "seller" ? ui.t("sd.tabOrders") : ui.t("menu.orders")}</span>
                </button>
                )}
                {user?.role === "seller" ? (
                  <button type="button" onClick={() => goSellerTab("home")} className={drawerRowCls}>
                    {iconStore} <span>{ui.t("menu.sellerDash")}</span>
                  </button>
                ) : user?.role !== "admin" ? (
                  <button type="button" onClick={() => goBecomeSeller()} className={drawerRowCls}>
                    {iconStore} <span>{ui.t("menu.becomeSeller")}</span>
                  </button>
                ) : null}
                {user?.role === "seller" && (
                  <button type="button" onClick={() => { dismissBadge("drawer-plans"); goSellerTab("plans"); }} className={drawerRowCls}>
                    {aCrown} <span className="flex-1">{ui.t("sd.tabPlans")}</span>
                  </button>
                )}
                {user?.role === "seller" && (
                  <button type="button" onClick={() => goSellerTab("wallet")} className={drawerRowCls}>
                    {iconWallet} <span>{ui.t("menu.wallet")}</span>
                  </button>
                )}
                <button type="button" onClick={() => goView("support")} className={drawerRowCls}>
                  {iconChat} <span>{ui.t("menu.support")}</span>
                </button>
                <button type="button" onClick={() => goView("account")} className={drawerRowCls}>
                  {iconUser} <span>{ui.t("menu.myAccount")}</span>
                </button>
                {user?.role === "admin" && (
                  <button type="button" onClick={() => goView("admin")} className={drawerRowCls}>
                    {iconGear} <span>{ui.t("menu.admin")}</span>
                  </button>
                )}
                {(enabledLangs.length > 1 || enabledCurrencies.length > 1) && <div className="my-2 border-t border-[var(--border)]" />}
                {enabledLangs.length > 1 && (<>
                <p className="px-3 pb-1 text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
                  {ui.t("menu.language")}
                </p>
                <div className="flex flex-wrap gap-2 px-3 pb-2" role="group" aria-label={ui.t("menu.language")}>
                  {/* Only languages the Admin has switched ON are shown. */}
                  {enabledLangs.map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-label={l === "en" ? "Switch language to English" : l === "hi" ? "Switch language to Hindi" : "Switch language to Arabic"}
                      aria-pressed={effectiveLang === l}
                      onClick={() => changeLang(l)}
                      className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-bold ${effectiveLang === l ? "border-[var(--gold)] bg-[var(--gold)] text-[var(--gold-ink)]" : "border-[var(--border)] text-[var(--text)]"}`}
                    >
                      {l === "en" ? "EN — English" : l === "hi" ? "हिंदी" : "العربية"}
                    </button>
                  ))}
                </div>
                </>)}
                {enabledCurrencies.length > 1 && (<>
                <p className="px-3 pb-1 pt-1 text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
                  {ui.t("menu.currency")}
                </p>
                <div className="flex flex-wrap gap-2 px-3 pb-4" role="group" aria-label={ui.t("menu.currency")}>
                  {/* Only currencies the Admin has switched ON are shown. */}
                  {enabledCurrencies.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c === "INR" ? "Show prices in Indian Rupees" : c === "USD" ? "Show prices in US Dollars" : "Show prices in USDT"}
                      aria-pressed={effectiveCurrency === c}
                      onClick={() => changeCurrency(c)}
                      className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-bold ${effectiveCurrency === c ? "border-[var(--gold)] bg-[var(--gold)] text-[var(--gold-ink)]" : "border-[var(--border)] text-[var(--text)]"}`}
                    >
                      {c === "INR" ? "₹ INR" : c === "USD" ? "$ USD" : "USDT"}
                    </button>
                  ))}
                </div>
                </>)}
              </nav>
            </aside>
          </div>
        )}

        <main className={`mx-auto ${containerW} px-3 pt-3 min-[400px]:px-4 lg:px-6 lg:pt-5 ${(layoutDesign === "menu" || layoutDesign === "minimal") ? "pb-10" : "pb-28 sm:pb-24"}`}>
          {user && user.mustChangePassword && user.role !== "admin" && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-amber-400 bg-[var(--amber-bg)] px-4 py-3">
              <p className="min-w-0 flex-1 text-sm font-bold text-[var(--text)]">{ui.t("cp.tempNotice")}</p>
              <button type="button" onClick={() => (user.role === "seller" ? goSellerTab("my") : setView("account"))} className={primaryBtn + " px-3 py-2 text-[13px]"}>{ui.t("cp.tempBtn")}</button>
            </div>
          )}
          {view === "shop" && (
            <ShopView
              user={user}
              onNeedAuth={() => setView("account")}
              onBecomeSeller={goBecomeSeller}
              onGoSeller={() => goSellerTab("home")}
              onGoCart={() => setView("cart")}
              cartCount={cartCount}
              category={shopCategory}
              onCategoryChange={setShopCategory}
              search={shopSearch}
              onSearchChange={setShopSearch}
              filterOpen={filterOpen}
              onFilterOpenChange={setFilterOpen}
              sortMode={sortMode}
              onSortModeChange={setSortMode}
              priceMin={priceMin}
              onPriceMinChange={setPriceMin}
              priceMax={priceMax}
              onPriceMaxChange={setPriceMax}
            />
          )}
          {view === "external" && <ExternalProductsPage />}
          {view === "cart" && (
            <CartView
              user={user}
              onCheckout={() => setView("checkout")}
              onShop={() => setView("shop")}
            />
          )}
          {view === "checkout" && (
            <CheckoutView user={user} onDone={() => setView("orders")} onCart={() => setView("cart")} />
          )}
          {view === "orders" && <OrdersView user={user} />}
          {view === "account" && (
            <AccountView
              user={user}
              onAuth={handleAuth}
              onSignOut={handleSignOut}
              onGoSeller={() => goSellerTab("home")}
              onGoAdmin={() => setView("admin")}
              onGoSupport={goSupportChat}
              onUserUpdated={handleUserUpdated}
              convertIntentUserId={convertIntentUserId}
              onConvertIntentConsumed={() => setConvertIntentUserId(null)}
              onLangChange={changeLang}
              onCurrencyChange={changeCurrency}
              storeName={storeName}
              externalError={googleError}
              headerLogoUrl={headerLogoUrl}
            />
          )}
          {view === "seller" && (
            <SellerView
              key={sellerKey}
              user={user}
              onSignOut={handleSignOut}
              initialTab={sellerTab}
              onTabChange={(tab) => setSellerTab(tab)}
              onUserUpdated={handleUserUpdated}
              onGoAccount={() => setView("account")}
              onBecomeSeller={goBecomeSeller}
              onGoSupport={goSupportChat}
              onGoShop={() => setView("shop")}
            />
          )}
          {view === "admin" && <AdminView user={user} settings={settings.data} onUserUpdated={handleUserUpdated} onBackToStore={() => setView("shop")} previewTheme={themePreview} onPreviewTheme={applyThemePreview} />}
          {view === "support" && (
            <SupportView key={supportVisit} user={user} settings={settings.data} onNeedAuth={() => setView("account")} focusSignal={chatFocusSignal} startInChat={supportStartInChat} />
          )}
          {view === "info" && (
            <InfoPage page={infoPage} onBack={() => setView("shop")} onGoSupport={goSupportChat} />
          )}
        </main>

        <footer className={`mx-auto ${containerW} px-3 min-[400px]:px-4 ${(layoutDesign === "menu" || layoutDesign === "minimal") ? "pb-8" : "pb-28 sm:pb-20"}`}>
          {contactSectionOn && view === "shop" && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm">
              <h3 className="font-display text-lg font-bold text-[var(--text)]">{ui.t("foot.contactUs")}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">
                <strong className="font-display text-[var(--accent)]">{storeName}</strong>{" "}
                {ui.t("foot.text")}
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {contactEmail ? (
                  <a href={`mailto:${contactEmail}`} className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--gold)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.supportEmail")}</span>
                      <span className="block break-all font-semibold text-[var(--accent)]">{contactEmail}</span>
                    </span>
                  </a>
                ) : null}
                {contactPhone ? (
                  <a href={`tel:${contactPhone.replace(/[^+0-9]/g, "")}`} className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--gold)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.13.96.36 1.9.7 2.8a2 2 0 0 1-.45 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.45c.9.34 1.84.57 2.8.7A2 2 0 0 1 22 16.9z" /></svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.helpline")}</span>
                      <span className="block font-semibold text-[var(--accent)]">{contactPhone}</span>
                    </span>
                  </a>
                ) : null}
                {contactWhatsappRaw ? (
                  <a href={`https://wa.me/${contactWhatsappIntl}`} target="_blank" rel="noreferrer" className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[#25d366]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3.1-.4-4.4-1.2L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z" fill="currentColor" stroke="none" /><g transform="translate(5.9,5.9) scale(0.55)" stroke="#fff" strokeWidth="3"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.13.96.36 1.9.7 2.8a2 2 0 0 1-.45 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.45c.9.34 1.84.57 2.8.7A2 2 0 0 1 22 16.9z" /></g></svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.whatsapp")}</span>
                      <span className="block font-semibold text-[var(--accent)]">{contactWhatsappRaw}</span>
                    </span>
                  </a>
                ) : null}
                <button type="button" onClick={goSupport} className="flex items-start gap-3 text-start">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--gold)]">
                    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3.1-.4-4.4-1.2L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z" /><path d="M8 11.5h8" /><path d="M8 8.5h5" /></svg>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.liveChat")}</span>
                    <span className="block font-semibold text-[var(--accent)]">{ui.t("foot.liveChatSub")} →</span>
                  </span>
                </button>
                {contactMarkets ? (
                  <p className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--gold)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a13.5 13.5 0 0 1 0 18" /><path d="M12 3a13.5 13.5 0 0 0 0 18" /></svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.markets")}</span>
                      <span className="block font-semibold text-[var(--text)]">{contactMarkets}</span>
                    </span>
                  </p>
                ) : null}
                {contactBizAddress ? (
                  <p className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--gold)]">
                      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-[var(--dim)]">{ui.t("foot.address")}</span>
                      <span className="block font-semibold text-[var(--text)]">{contactBizAddress}</span>
                    </span>
                  </p>
                ) : null}
                {!contactEmail && !contactPhone && !contactMarkets && !contactWhatsappRaw && !contactBizAddress ? (
                  <p className="text-sm text-[var(--dim)] sm:col-span-2">{ui.t("foot.contactSoon")}</p>
                ) : null}
              </div>
            </div>
          )}
          <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-4 text-sm text-[var(--dim)] sm:flex-row sm:items-center">
            <p>
              <strong className="font-display text-[var(--accent)]">{storeName}</strong>
            </p>
            <button
              type="button"
              onClick={goSupport}
              className="font-semibold text-[var(--accent)] sm:ml-auto"
            >
              {ui.t("foot.support")}
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-sm">
            <button type="button" onClick={() => goInfo("about")} className="font-medium text-[var(--dim)] hover:text-[var(--accent)]">{ui.t("foot.about")}</button>
            <button type="button" onClick={() => goInfo("privacy")} className="font-medium text-[var(--dim)] hover:text-[var(--accent)]">{ui.t("foot.privacy")}</button>
            <button type="button" onClick={() => goInfo("terms")} className="font-medium text-[var(--dim)] hover:text-[var(--accent)]">{ui.t("foot.terms")}</button>
            <button type="button" onClick={() => goInfo("returns")} className="font-medium text-[var(--dim)] hover:text-[var(--accent)]">{ui.t("foot.returns")}</button>
          </div>
          <div className="mt-3 flex flex-col gap-1 border-t border-[var(--border)] pt-3 text-xs text-[var(--dim)] sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} {storeName}. {ui.t("foot.rights")}</p>
            <p>{ui.t("foot.payments")}</p>
          </div>
        </footer>

        {user?.role === "seller" && view !== "seller" && view !== "admin" && (
          <SellerBottomBar
            active={view === "shop" ? "shop" : null}
            onShop={() => setView("shop")}
            onTab={goSellerTab}
            pendingShipment={sellerPending}
            walletUnread={walletUnread}
          />
        )}

        {installHelp && (
          <div className="fixed inset-x-4 bottom-24 z-[70] mx-auto max-w-md rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-2xl" role="alertdialog" aria-modal="false" aria-label={ui.t("menu.installApp")}>
            <p className="font-display text-base font-extrabold text-[var(--text)]">{ui.t("menu.installApp")}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{ui.t("menu.installAppHelp")}</p>
            <button type="button" onClick={() => setInstallHelp(false)} className="mt-3 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]">{ui.t("menu.gotIt")}</button>
          </div>
        )}

        {showBackToTop && (
          <button
            type="button"
            aria-label={ui.t("nav.top")}
            title={ui.t("nav.top")}
            onClick={() => {
              const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
            }}
            className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)] shadow-[0_8px_28px_rgba(15,23,42,0.18)] transition hover:bg-[var(--surface-alt)] sm:bottom-24 sm:right-6 sm:h-12 sm:w-12"
          >
            <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></svg>
          </button>
        )}

        {view !== "seller" && view !== "admin" && user?.role !== "seller" && layoutDesign !== "menu" && layoutDesign !== "minimal" && (
        <nav
          aria-label="Main navigation"
          className={`fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] shadow-[0_-6px_20px_rgba(15,23,42,0.08)] pb-safe transition-all duration-300 sm:hidden ${navHidden ? "translate-y-[160%] opacity-0 pointer-events-none" : ""}`}
        >
          <div className="grid" style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}>
            {NAV.map((n) => (
              <button
                key={n.key}
                type="button"
                aria-label={n.key === "cart" && cartCount > 0 ? `${n.label} (${cartCount})` : n.key === "wallet" && walletUnread > 0 ? `${n.label}, ${ui.t("sd.newWalletActivity")}` : n.key === "seller" && sellerPending > 0 ? `${n.label}, ${ui.t("sd.newOrdersToShip")}` : n.label}
                aria-current={navCurrent(n) ? "page" : undefined}
                onClick={() => { if (n.isNew) dismissBadge("nav-products"); navGo(n); }}
                className={`relative flex min-h-[4rem] flex-col items-center justify-center gap-1 pb-2 pt-2.5 text-[10px] font-medium leading-tight tracking-wide ${
                  navCurrent(n) ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                {navCurrent(n) && <span aria-hidden className="absolute left-1/2 top-0 h-[3px] w-8 -translate-x-1/2 rounded-full bg-[var(--accent)]" />}
                {n.isNew && <NewBadge id="nav-products" className="absolute right-0.5 top-0.5" />}
                {n.key === "wallet" && walletUnread > 0 && <span aria-hidden className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[var(--gold)]" />}
                {n.key === "seller" && sellerPending > 0 && <span aria-hidden className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[var(--gold)]" />}
                                {n.key === "cart" && cartCount > 0 && <span aria-hidden className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[10px] font-bold text-[var(--gold-ink)]">{cartCount > 99 ? "99+" : cartCount}</span>}{n.key === "filter" && activeFilterCount > 0 && <span aria-hidden className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[10px] font-bold text-[var(--gold-ink)]">{activeFilterCount}</span>}
                <span className="flex leading-none">{n.icon}</span>
                <span className="max-w-full truncate px-0.5">{n.label}</span>
              </button>
            ))}
          </div>
        </nav>

        )}
        {view !== "seller" && view !== "admin" && user?.role !== "seller" && layoutDesign !== "menu" && layoutDesign !== "minimal" && (
        <nav
          aria-label="Desktop navigation"
          className={`scrollbar-none fixed bottom-5 left-1/2 z-40 hidden max-w-[calc(100vw-1.5rem)] -translate-x-1/2 gap-1 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[0_8px_28px_rgba(15,23,42,0.12)] transition-all duration-300 sm:flex ${navHidden ? "translate-y-[160%] opacity-0 pointer-events-none" : ""}`}
        >
          {NAV.map((n) => (
            <button
              key={n.key}
              type="button"
              aria-label={n.key === "cart" && cartCount > 0 ? `${n.label} (${cartCount})` : n.key === "wallet" && walletUnread > 0 ? `${n.label}, ${ui.t("sd.newWalletActivity")}` : n.key === "seller" && sellerPending > 0 ? `${n.label}, ${ui.t("sd.newOrdersToShip")}` : n.label}
              aria-current={navCurrent(n) ? "page" : undefined}
              onClick={() => { if (n.isNew) dismissBadge("nav-products"); navGo(n); }}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-sm font-semibold lg:px-4 ${
                navCurrent(n) ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--dim)] hover:bg-[var(--surface-alt)]"
              }`}
            >
              {n.icon} {n.label}
              {n.isNew && <NewBadge id="nav-products" />}
              {n.key === "wallet" && walletUnread > 0 && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--gold)]" />}
              {n.key === "seller" && sellerPending > 0 && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--gold)]" />}
                            {n.key === "cart" && cartCount > 0 && <span aria-hidden className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[11px] font-bold text-[var(--gold-ink)]">{cartCount > 99 ? "99+" : cartCount}</span>}{n.key === "filter" && activeFilterCount > 0 && <span aria-hidden className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[11px] font-bold text-[var(--gold-ink)]">{activeFilterCount}</span>}
            </button>
          ))}
          {user?.role === "admin" && (
            <button
              type="button"
              aria-label="Admin"
              aria-current={view === "admin" ? "page" : undefined}
              onClick={() => setView("admin")}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-2 text-sm font-semibold lg:px-4 ${
                view === "admin" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--dim)] hover:bg-[var(--surface-alt)]"
              }`}
            >
              {iconGear} {ui.t("nav.admin")}
            </button>
          )}
        </nav>
        )}
      </div>
    </UiContext.Provider>
  );
}
