import Stripe from "stripe";

const BASE = "https://api.abacatepay.com/v1";

export async function billing() {
  return fetch(`${BASE}/billing/create`, { method: "POST" });
}

export async function checkout() {
  return fetch("https://api.abacatepay.com/v2/checkouts/get?id=1");
}

const stripe = new Stripe(process.env.K!, { apiVersion: "2024-06-20" });

export async function session() {
  return stripe.checkout.sessions.create({});
}
