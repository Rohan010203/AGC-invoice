import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const functionUrl = "https://ewxofbyiyenpcvbjkykt.supabase.co/functions/v1/invoice-studio";
const configResponse = await fetch(`${functionUrl}/config`);
if (!configResponse.ok) throw new Error("Could not load invoice app configuration.");
const config = await configResponse.json();
const client = createClient(config.supabaseUrl, config.anonKey);
const el = (id) => document.getElementById(id);
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let signupMode = false;
let currentUser = null;
let invoices = [];

function notify(message, kind = "success") {
  const box = el("notice"); box.textContent = message; box.className = `alert ${kind}`; box.hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function clearNotice() { el("notice").hidden = true; }
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
function statusClass(value) { return String(value || "Unpaid").toLowerCase().replaceAll(" ", "-"); }
function tableRows(rows) {
  if (!rows.length) return '<div class="empty">No invoices yet.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Client</th><th>Phone</th><th>Date</th><th>Total</th><th>Payment</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><b>${escapeHtml(row.invoice_no)}</b></td><td>${escapeHtml(row.client_name)}</td><td>${escapeHtml(row.client_phone)}</td><td>${escapeHtml(row.invoice_date)}</td><td>${money(row.total)}</td><td><span class="status ${statusClass(row.payment_status)}">${escapeHtml(row.payment_status)}</span></td><td><a href="#invoice/${encodeURIComponent(row.id)}">Open →</a></td></tr>`).join("")}</tbody></table></div>`;
}
async function api(path, options = {}) {
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch(`${functionUrl}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", apikey: config.anonKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
  });
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    const body = contentType.includes("application/json") ? await response.json() : null;
    throw new Error(body?.error || `Request failed (${response.status}).`);
  }
  return contentType.includes("application/json") ? await response.json() : response;
}
function addRow(name = "", qty = 1, rate = "") {
  const row = document.createElement("div"); row.className = "service-row";
  row.innerHTML = `<input name="service_name[]" placeholder="e.g. Wedding cinematic reel" required><input name="qty[]" type="number" min="0.01" step="0.01" value="1" required><input name="rate[]" type="number" min="0" step="0.01" placeholder="0.00" required><button type="button" class="remove" title="Remove">×</button>`;
  const fields = row.querySelectorAll("input"); fields[0].value = name; fields[1].value = qty; fields[2].value = rate;
  row.querySelector(".remove").addEventListener("click", () => { if (el("serviceRows").children.length > 1) row.remove(); calculate(); });
  row.querySelectorAll("input").forEach((field) => field.addEventListener("input", calculate));
  el("serviceRows").append(row); calculate();
}
function calculate() {
  const subtotal = [...document.querySelectorAll("#serviceRows .service-row")].reduce((sum, row) => sum + Number(row.children[1].value || 0) * Number(row.children[2].value || 0), 0);
  const discount = Number(el("discount")?.value || 0);
  const advance = Number(document.querySelector('[name="advance_received"]')?.value || 0);
  el("subtotal").textContent = money(subtotal); el("discountView").textContent = money(discount);
  el("advanceView").textContent = money(advance); el("balanceDue").textContent = money(Math.max(0, subtotal - discount - advance));
}
function nextInvoiceNumber() {
  const max = invoices.reduce((highest, row) => Math.max(highest, Number(String(row.invoice_no).match(/(\d+)$/)?.[1] || 0)), 0);
  return `AGC-${String(max + 1).padStart(3, "0")}`;
}
function resetForm() {
  const form = el("invoiceForm"); form.reset();
  form.elements.invoice_no.value = nextInvoiceNumber(); form.elements.invoice_date.value = new Date().toISOString().slice(0, 10);
  el("serviceRows").replaceChildren(); addRow();
}
async function loadInvoices() {
  const data = await api("/api/invoices"); invoices = data.invoices || [];
  el("invoiceCount").textContent = String(data.count || 0); el("paidTotal").textContent = money(data.income || 0);
  el("recentInvoices").innerHTML = tableRows(invoices.slice(0, 8)); el("allInvoices").innerHTML = tableRows(invoices);
  if (!el("invoiceForm").elements.invoice_no.value) resetForm();
}
async function downloadInvoiceImage(id, invoice) {
  const pdfResponse = await api(`/api/invoices/${encodeURIComponent(id)}/pdf`);
  const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.mjs";
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await pdfResponse.arrayBuffer()) }).promise;
  try {
    const page = await pdfDocument.getPage(1);
    const viewport = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Could not prepare the invoice image.");
    await page.render({ canvasContext: context, viewport, background: "#ffffff" }).promise;
    // The PDF may have been generated by an older Edge Function version. Correct
    // its displayed final total in the downloaded image using the saved invoice.
    const text = await page.getTextContent();
    const totalLabel = text.items.find((item) => typeof item.str === "string" && /^Total\s*:/i.test(item.str.trim()));
    if (totalLabel) {
      const baseline = viewport.convertToViewportPoint(0, totalLabel.transform[5])[1];
      const xLeft = viewport.convertToViewportPoint(350, 0)[0];
      const xLabel = viewport.convertToViewportPoint(452, 0)[0];
      const xAmount = viewport.convertToViewportPoint(505, 0)[0];
      const balanceDue = Math.max(0, Number(invoice.subtotal) - Number(invoice.advance_received || 0) - Number(invoice.discount || 0));
      context.fillStyle = "#ffffff";
      context.fillRect(xLeft, baseline - 13 * viewport.scale, xAmount - xLeft + 5, 17 * viewport.scale);
      context.fillStyle = "#b5121b";
      context.font = `bold ${11 * viewport.scale}px Arial, sans-serif`;
      context.textAlign = "right";
      context.textBaseline = "alphabetic";
      context.fillText("Total :", xLabel, baseline);
      context.fillText(money(balanceDue).replace(/^₹/, ""), xAmount, baseline);
    }
    const image = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!image) throw new Error("Could not export the invoice image.");
    const url = URL.createObjectURL(image); const link = document.createElement("a");
    link.href = url; link.download = `${invoice.invoice_no}.png`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    // Some PDF.js builds expose a document proxy without a destroy method.
    // The rendered canvas is already exported, so cleanup is best-effort.
    if (typeof pdfDocument.destroy === "function") await pdfDocument.destroy();
  }
}
async function showInvoice(id) {
  const data = await api(`/api/invoices/${encodeURIComponent(id)}`); const row = data.invoice; const items = row.items_json || [];
  const balanceDue = Math.max(0, Number(row.total) - Number(row.advance_received || 0));
  el("detailView").innerHTML = `<div class="detail-head"><div><p class="eyebrow">INVOICE</p><h1>${escapeHtml(row.invoice_no)}</h1><p>${escapeHtml(row.client_name)} · ${escapeHtml(row.invoice_date)}</p></div><span class="status ${statusClass(row.payment_status)}">${escapeHtml(row.payment_status)}</span></div><section class="panel"><div class="detail-summary"><div><span>Client</span><b>${escapeHtml(row.client_name)}</b><small>${escapeHtml(row.client_phone)} · ${escapeHtml(row.client_address)}</small></div><div><span>Total</span><b class="amount">${money(balanceDue)}</b></div></div><div class="section-title">Invoice items</div><div class="table-wrap"><table><thead><tr><th>Service</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.qty)}</td><td>${money(item.rate)}</td><td>${money(Number(item.qty) * Number(item.rate))}</td></tr>`).join("")}</tbody></table></div><div class="totals-text"><p>Subtotal <b>${money(row.subtotal)}</b></p><p>Advance received <b>− ${money(row.advance_received)}</b></p><p>Discount <b>− ${money(row.discount)}</b></p><p class="total-line">Total <b>${money(balanceDue)}</b></p></div><p class="muted">Payment mode: ${escapeHtml(row.payment_mode || "Not specified")}</p></section><div class="bottom-actions"><button class="btn primary" id="downloadImage">Download</button><a class="btn outline" href="#create">Create another invoice</a><a href="#history">Invoice history</a></div>`;
  el("downloadImage").addEventListener("click", async () => {
    try { await downloadInvoiceImage(id, row); }
    catch (error) { notify(error.message, "error"); }
  });
}
function showProfile(user) {
  const metadata = user.user_metadata || {};
  const displayName = metadata.full_name || metadata.name || "Your account";
  const createdAt = user.created_at ? new Date(user.created_at).toLocaleDateString() : "Not available";
  el("profileView").innerHTML = `<div class="detail-head"><div><p class="eyebrow">ACCOUNT</p><h1>Profile</h1><p>Your signed-in Invoice Studio account.</p></div></div><section class="panel profile-card"><div class="profile-avatar" aria-hidden="true">${escapeHtml((user.email || "A").slice(0, 1).toUpperCase())}</div><div class="profile-info"><h2>${escapeHtml(displayName)}</h2><p>${escapeHtml(user.email || "Email unavailable")}</p></div><div class="profile-details"><div><span>Email</span><b>${escapeHtml(user.email || "Not available")}</b></div><div><span>Account created</span><b>${escapeHtml(createdAt)}</b></div></div></section>`;
}
async function renderRoute() {
  clearNotice(); if (!currentUser) return;
  el("homeView").hidden = true; el("historyView").hidden = true; el("profileView").hidden = true; el("detailView").hidden = true;
  const route = location.hash.replace(/^#/, "") || "create";
  try {
    if (route.startsWith("invoice/")) { await showInvoice(decodeURIComponent(route.slice(8))); el("detailView").hidden = false; }
    else if (route === "profile") { showProfile(currentUser); el("profileView").hidden = false; }
    else if (route === "history") { await loadInvoices(); el("historyView").hidden = false; }
    else { await loadInvoices(); resetForm(); el("homeView").hidden = false; }
  } catch (error) { notify(error.message, "error"); el("homeView").hidden = false; }
}
function setAuthenticated(user) {
  currentUser = user; el("authView").hidden = !!user; el("appView").hidden = !user;
  el("accountAction").textContent = user ? "Sign out" : "Sign in";
  if (user) renderRoute();
}

el("authToggle").addEventListener("click", () => {
  signupMode = !signupMode; el("authSubmit").textContent = signupMode ? "Create account" : "Sign in"; el("authToggle").textContent = signupMode ? "Back to sign in" : "Create account"; el("authForm").elements.password.autocomplete = signupMode ? "new-password" : "current-password";
});
el("authForm").addEventListener("submit", async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget); const email = form.get("email"); const password = form.get("password"); const message = el("authMessage"); message.hidden = true;
  try {
    const result = signupMode ? await client.auth.signUp({ email, password }) : await client.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    if (signupMode && result.data.user?.identities?.length === 0) {
      message.textContent = "An account with this email already exists. Sign in, or resend the confirmation email if it is not verified."; message.className = "alert error"; message.hidden = false; return;
    }
    if (signupMode && !result.data.session) { message.textContent = "Check your email to confirm your account, then sign in."; message.hidden = false; return; }
    setAuthenticated(result.data.user);
  } catch (error) {
    const errorText = error.message || "Sign-in failed.";
    message.textContent = signupMode && /already registered|user already exists/i.test(errorText)
      ? "An account with this email already exists. Sign in, or resend the confirmation email if it is not verified."
      : errorText;
    message.className = "alert error"; message.hidden = false;
  }
});
el("resendConfirmation").addEventListener("click", async () => {
  const email = el("authForm").elements.email.value.trim(); const message = el("authMessage"); message.hidden = true;
  if (!email) { message.textContent = "Enter your email address first."; message.className = "alert error"; message.hidden = false; return; }
  try {
    const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${location.origin}${location.pathname}` } });
    if (error) throw error;
    message.textContent = "If this account still needs confirmation, a new email has been sent. Check your inbox and spam folder."; message.className = "alert success"; message.hidden = false;
  } catch (error) { message.textContent = error.message || "Could not resend the confirmation email."; message.className = "alert error"; message.hidden = false; }
});
el("accountAction").addEventListener("click", async () => { if (currentUser) await client.auth.signOut(); else window.scrollTo({ top: 0, behavior: "smooth" }); });
el("addRow").addEventListener("click", () => addRow()); el("discount").addEventListener("input", calculate); document.querySelector('[name="advance_received"]').addEventListener("input", calculate);
el("invoiceForm").addEventListener("submit", async (event) => {
  event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
  const names = data.getAll("service_name[]"); const quantities = data.getAll("qty[]"); const rates = data.getAll("rate[]");
  const invoice = { invoice_no: data.get("invoice_no"), invoice_date: data.get("invoice_date"), payment_status: data.get("payment_status"), client_name: data.get("client_name"), client_phone: data.get("client_phone"), client_address: data.get("client_address"), items: names.map((name, index) => ({ name, qty: quantities[index], rate: rates[index] })), discount: data.get("discount"), advance_received: data.get("advance_received"), payment_mode: data.get("payment_mode"), notes: data.get("notes") };
  const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
  try { const result = await api("/api/invoices", { method: "POST", body: JSON.stringify(invoice) }); location.hash = `invoice/${encodeURIComponent(result.invoice.id)}`; }
  catch (error) { notify(error.message, "error"); }
  finally { submit.disabled = false; }
});
window.addEventListener("hashchange", renderRoute);
client.auth.onAuthStateChange((_event, session) => setAuthenticated(session?.user || null));
const { data: { session } } = await client.auth.getSession(); setAuthenticated(session?.user || null);
if (!document.querySelector("#serviceRows .service-row")) addRow();
