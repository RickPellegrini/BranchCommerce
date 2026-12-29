import { auth } from "@clerk/nextjs/server"
import { cookies } from "next/headers"
import { NextRequest, NextResponse } from "next/server"

import { api } from "@/convex/_generated/api"
import { hashStoreCartToken, STORE_CART_COOKIE } from "@/lib/store/cart-token"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { getStoreServerKey } from "@/lib/store/server-key"

type CheckoutPayload = {
  customer?: {
    email?: string
    name?: string
    phone?: string
  }
  shippingAddress?: {
    name?: string
    phone?: string
    zipCode?: string
    street?: string
    number?: string
    complement?: string
    district?: string
    city?: string
    state?: string
  }
}

type MercadoPagoPreferenceResponse = {
  id: string
  external_reference?: string
  init_point?: string
  sandbox_init_point?: string
}

function getMercadoPagoAccessToken() {
  return process.env.MERCADO_PAGO_STORE_ACCESS_TOKEN ?? process.env.MERCADO_PAGO_ACCESS_TOKEN ?? ""
}

class CheckoutError extends Error {}

function getRequiredString(value: string | undefined, field: string) {
  const clean = value?.trim()
  if (!clean) throw new CheckoutError(`${field} obrigatório.`)
  return clean
}

export async function POST(request: NextRequest) {
  try {
    const accessToken = getMercadoPagoAccessToken()
    if (!accessToken) {
      return NextResponse.json(
        { ok: false, error: "Pagamento temporariamente indisponível. Tente novamente mais tarde." },
        { status: 503 },
      )
    }

    const cookieStore = await cookies()
    const cartToken = cookieStore.get(STORE_CART_COOKIE)?.value
    if (!cartToken) {
      return NextResponse.json({ ok: false, error: "Carrinho não encontrado." }, { status: 400 })
    }

    const body = (await request.json()) as CheckoutPayload
    const { userId } = await auth()
    const origin = new URL(request.url).origin
    const client = await getConvexHttpClient({ requireAuth: Boolean(userId) })
    const serverKey = getStoreServerKey()

    const pending = await client.mutation(api.storeCheckout.createPendingOrder, {
      cartTokenHash: hashStoreCartToken(cartToken),
      clerkUserId: userId ?? undefined,
      customer: {
        email: getRequiredString(body.customer?.email, "Email"),
        name: getRequiredString(body.customer?.name, "Nome"),
        phone: body.customer?.phone?.trim() || undefined,
      },
      shippingAddress: {
        name: body.shippingAddress?.name?.trim() || getRequiredString(body.customer?.name, "Nome"),
        phone: body.shippingAddress?.phone?.trim() || body.customer?.phone?.trim() || undefined,
        zipCode: getRequiredString(body.shippingAddress?.zipCode, "CEP"),
        street: getRequiredString(body.shippingAddress?.street, "Rua"),
        number: getRequiredString(body.shippingAddress?.number, "Numero"),
        complement: body.shippingAddress?.complement?.trim() || undefined,
        district: getRequiredString(body.shippingAddress?.district, "Bairro"),
        city: getRequiredString(body.shippingAddress?.city, "Cidade"),
        state: getRequiredString(body.shippingAddress?.state, "UF"),
      },
    })

    if (!pending.order) throw new CheckoutError("Pedido não foi criado.")

    const orderUrl = `${origin}/loja/pedido/${pending.order.orderNumber}`
    const endpoint = "https://api.mercadopago.com/checkout/preferences"
    const orderNumber = pending.order.orderNumber
    const readPreference = async (id: string) => {
      const response = await fetch(endpoint + "/" + encodeURIComponent(id), {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      })
      if (!response.ok) throw new CheckoutError("Não foi possível recuperar o pagamento do pedido.")
      const data = (await response.json()) as MercadoPagoPreferenceResponse
      if (data.id !== id || data.external_reference !== orderNumber)
        throw new CheckoutError("A referência do pagamento não corresponde ao pedido.")
      return data
    }
    let preference: MercadoPagoPreferenceResponse
    if (pending.order.mpPreferenceId) {
      preference = await readPreference(pending.order.mpPreferenceId)
    } else {
      const mpResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          items: pending.items.map((item) => ({
            id: String(item.storeProductId),
            title: item.titleSnapshot,
            quantity: item.quantity,
            unit_price: item.unitPrice,
            currency_id: "BRL",
          })),
          payer: {
            name: body.customer?.name,
            email: body.customer?.email,
            phone: body.customer?.phone ? { number: body.customer.phone } : undefined,
          },
          shipments: {
            cost: pending.order.shippingTotal,
            mode: "not_specified",
          },
          external_reference: pending.order.orderNumber,
          notification_url:
            process.env.MERCADO_PAGO_STORE_NOTIFICATION_URL ??
            process.env.MERCADO_PAGO_NOTIFICATION_URL ??
            `${origin}/api/store/payments/mp-webhook`,
          back_urls: {
            success: orderUrl,
            pending: orderUrl,
            failure: `${origin}/loja/checkout?payment=failed`,
          },
          auto_return: "approved",
          metadata: {
            branch_channel: "storefront",
            order_number: pending.order.orderNumber,
          },
        }),
      })

      if (!mpResponse.ok)
        throw new CheckoutError("O Mercado Pago não iniciou o pagamento. Tente novamente.")
      preference = (await mpResponse.json()) as MercadoPagoPreferenceResponse
    }
    const attached = await client.mutation(api.storeCheckout.attachPaymentPreference, {
      serverKey,
      orderId: pending.order._id,
      mpPreferenceId: preference.id,
    })
    if (attached.preferenceId !== preference.id)
      preference = await readPreference(attached.preferenceId)

    return NextResponse.json({
      ok: true,
      orderNumber: pending.order.orderNumber,
      preferenceId: preference.id,
      initPoint: preference.init_point ?? preference.sandbox_init_point,
      sandboxInitPoint: preference.sandbox_init_point,
    })
  } catch (error) {
    if (error instanceof CheckoutError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
    }
    console.error("[store/mp-preference] falha ao preparar pedido")
    return NextResponse.json(
      {
        ok: false,
        error: "Não foi possível preparar o pedido. Confira o carrinho e tente novamente.",
      },
      { status: 400 },
    )
  }
}
