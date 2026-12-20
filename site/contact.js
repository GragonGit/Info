// Blendet die Kontaktdaten erst nach Klick ein. build.mjs ersetzt den Platzhalter
// durch die verschleierten Daten, damit sie nicht im Klartext im Quelltext stehen.
const CONTACT_DATA = /* __CONTACT_DATA__ */ null;

function base64ToBytes(base64) {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function decode({ k, d }) {
  const key = base64ToBytes(k);
  const bytes = base64ToBytes(d).map((byte, i) => byte ^ key[i % key.length]);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function line(...content) {
  const p = document.createElement("p");
  p.append(...content);
  return p;
}

function link(href, text) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  return a;
}

function showContact() {
  const address = document.getElementById("contact-address");

  if (!CONTACT_DATA) {
    address.replaceChildren(line("Keine Kontaktdaten eingesetzt: Seite mit build.mjs bauen."));
  } else {
    const contact = decode(CONTACT_DATA);
    const lines = [line(contact.name), line(contact.street), line(contact.city)];
    if (contact.phone) {
      lines.push(line("Telefon: ", link(`tel:${contact.phone.replace(/[^\d+]/g, "")}`, contact.phone)));
    }
    lines.push(line("E-Mail: ", link(`mailto:${contact.email}`, contact.email)));
    address.replaceChildren(...lines);
  }

  document.getElementById("contact").hidden = false;
  document.getElementById("show-contact").hidden = true;
}

document.getElementById("show-contact").addEventListener("click", showContact, { once: true });
