// Baut die Seite nach dist/ und setzt die Kontaktdaten verschleiert in contact.js ein.
//
// Die Kontaktdaten kommen aus Umgebungsvariablen (auf GitHub: Repository-Secrets):
//   IMPRESSUM_NAME    Vor- und Nachname
//   IMPRESSUM_STREET  Straße und Hausnummer
//   IMPRESSUM_CITY    PLZ und Ort
//   IMPRESSUM_EMAIL   E-Mail-Adresse
//   IMPRESSUM_PHONE   Telefonnummer (optional)
//
// Lokale Vorschau mit Platzhalterdaten:  node build.mjs --demo

import { randomBytes } from "node:crypto";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const FIELDS = {
  name: { env: "IMPRESSUM_NAME", demo: "Erika Mustermann" },
  street: { env: "IMPRESSUM_STREET", demo: "Musterstraße 1" },
  city: { env: "IMPRESSUM_CITY", demo: "12345 Musterstadt" },
  email: { env: "IMPRESSUM_EMAIL", demo: "erika@example.com" },
  phone: { env: "IMPRESSUM_PHONE", demo: "+49 123 4567890", optional: true },
};

const PLACEHOLDER = "/* __CONTACT_DATA__ */ null";

function fail(message) {
  console.error(`build: ${message}`);
  process.exit(1);
}

function readContact(demo) {
  const contact = {};
  const missing = [];
  for (const [field, { env, demo: demoValue, optional }] of Object.entries(FIELDS)) {
    const value = demo ? demoValue : (process.env[env] ?? "").trim();
    if (value) contact[field] = value;
    else if (!optional) missing.push(env);
  }
  if (missing.length) fail(`Fehlende Kontaktdaten: ${missing.join(", ")}`);
  if (!contact.email.includes("@")) fail("IMPRESSUM_EMAIL sieht nicht nach einer E-Mail-Adresse aus");
  return contact;
}

// Kein Schutz vor Menschen, nur vor Scrapern, die den Quelltext nach Adressen durchsuchen:
// XOR mit einem pro Build neu gewürfelten Schlüssel, beides Base64-kodiert.
function obfuscate(contact) {
  const key = randomBytes(16);
  const plain = Buffer.from(JSON.stringify(contact), "utf8");
  const data = Buffer.from(plain.map((byte, i) => byte ^ key[i % key.length]));
  return JSON.stringify({ k: key.toString("base64"), d: data.toString("base64") });
}

const demo = process.argv.includes("--demo");
if (demo && process.env.CI) fail("--demo ist im CI nicht erlaubt");

const contact = readContact(demo);

rmSync("dist", { recursive: true, force: true });
cpSync("site", "dist", { recursive: true });

const script = readFileSync("dist/contact.js", "utf8");
if (script.split(PLACEHOLDER).length !== 2) fail(`Platzhalter ${PLACEHOLDER} nicht genau einmal in contact.js gefunden`);
writeFileSync("dist/contact.js", script.replace(PLACEHOLDER, obfuscate(contact)));

console.log(`build: dist/ gebaut${demo ? " (Demo-Daten)" : ""}`);
