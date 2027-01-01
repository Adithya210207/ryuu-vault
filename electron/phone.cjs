// The laptop's side of the Wi-Fi link. The phone is only ever asked; nothing of this computer is sent to it.
const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto')
const dgram = require('node:dgram')
const http = require('node:http')
const os = require('node:os')
const tls = require('node:tls')

const PORT = 47615
const sha = (data) => createHash('sha256').update(data).digest('hex')

/** An encrypted connection. With `print` it must be that very phone, checked before anything is said. */
function connect(address, print) {
  const [host, port = PORT] = address.split(':')
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: Number(port), rejectUnauthorized: false })
    const stop = (e) => { socket.destroy(); reject(e) }
    socket.setTimeout(4000, () => stop(new Error('No answer')))
    socket.once('error', stop)
    socket.once('secureConnect', () => {
      const seen = sha(socket.getPeerCertificate().raw)
      if (print && seen !== print) return stop(new Error('Another device'))
      socket.setTimeout(0)
      resolve({ socket, print: seen })
    })
  })
}

function request(socket, method, path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ createConnection: () => socket, method, path, headers: { Host: 'ryuu', ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, resolve)
    req.setTimeout(60_000, () => req.destroy(new Error('No answer')))
    req.once('error', reject)
    req.end(body)
  })
}
async function read(res) {
  const parts = []
  for await (const part of res) parts.push(part)
  return Buffer.concat(parts).toString('utf8')
}

/**
 * Asks on the Wi-Fi who is a Ryuu Vault phone. Says nothing about this computer. Some routers do not pass on a question
 * to everyone, so while a phone is being connected each address nearby is asked as well.
 */
function look(id, wait = 1500) {
  return new Promise((resolve) => {
    const found = []
    const ask = dgram.createSocket('udp4')
    const done = () => { clearTimeout(timer); try { ask.close() } catch { /* closed already */ } resolve(found) }
    const timer = setTimeout(done, wait)
    ask.on('error', done)
    ask.on('message', (text, from) => {
      const who = /^RYUU-VAULT! ([\w-]{1,64})$/.exec(text.toString())?.[1]
      if (!who || (id && who !== id)) return
      if (!found.includes(from.address)) found.push(from.address)
      if (id) done()
    })
    ask.bind(0, () => {
      ask.setBroadcast(true)
      for (const net of Object.values(os.networkInterfaces()).flat()) {
        if (net.family !== 'IPv4' || net.internal) continue
        const mask = net.netmask.split('.').map(Number)
        ask.send('RYUU-VAULT?', PORT, net.address.split('.').map((n, i) => (Number(n) | (~mask[i] & 255))).join('.'), () => {})
        const near = net.address.replace(/\d+$/, '')
        if (!id) for (let n = 1; n < 255; n++) ask.send('RYUU-VAULT?', PORT, near + n, () => {})
      }
    })
  })
}

/** `keep` and `load` store what is known about the phone, encrypted. */
module.exports = ({ load, keep }) => {
  const FAR = 'Your phone cannot be reached. Keep both on the same Wi-Fi, with the laptop link turned on in Ryuu Vault on the phone.'
  let searching
  let offer

  /** Connects where the phone was last, and looks for it when it has got another address. */
  async function reach() {
    const phone = load()
    if (!phone) throw new Error('No phone is connected.')
    try { return { phone, ...(await connect(phone.address, phone.print)) } } catch { /* looked for below */ }
    searching ??= look(phone.id).finally(() => { searching = undefined })
    for (const address of await searching) {
      // Just tried.
      if (address === phone.address) continue
      try {
        const open = await connect(address, phone.print)
        keep({ ...phone, address })
        return { phone, ...open }
      } catch { /* not this one */ }
    }
    throw new Error(FAR)
  }
  async function ask(method, path, headers, body) {
    const { phone, socket } = await reach()
    const res = await request(socket, method, path, { ...headers, Authorization: `Bearer ${phone.token}` }, body)
    if (res.statusCode === 401) { res.destroy(); throw new Error('The phone no longer knows this laptop. Connect it again in Settings.') }
    return res
  }

  return {
    ask,
    calls: {
      linked: async () => ({ phone: load()?.name }),
      /** A new secret for the QR code. Whoever scans it is offered to the user, never let in by itself. */
      async linkOffer() {
        offer = { secret: randomBytes(24).toString('base64url'), until: Date.now() + 5 * 60_000 }
        return { text: `ryuu-vault:${offer.secret}`, until: offer.until }
      },
      /** Looks for the phone that has scanned the code. Gives its name once it is there. */
      async linkSeek() {
        const mine = offer
        if (!mine || Date.now() > mine.until) return { over: true }
        if (mine.found) return { phone: mine.found.name }
        for (const address of await look()) {
          try {
            const { socket, print } = await connect(address)
            const sign = (text) => createHmac('sha256', mine.secret).update(text).digest('hex')
            const res = await request(socket, 'POST', '/pair', {}, JSON.stringify({ name: os.hostname(), proof: sign(`laptop ${print}`) }))
            const got = JSON.parse(await read(res))
            // The phone has to know the secret as well, or it is not the one that scanned the code.
            const proof = Buffer.from(String(got.proof ?? ''))
            const right = Buffer.from(sign(`phone ${print}`))
            if (res.statusCode !== 200 || offer !== mine || proof.length !== right.length || !timingSafeEqual(proof, right)) continue
            mine.found = { id: got.id, token: got.token, print, address, name: String(got.name || 'Phone').slice(0, 60) }
            return { phone: mine.found.name }
          } catch { /* the next one, if there is one */ }
        }
        return {}
      },
      async linkAccept({ yes }) {
        const found = offer?.found
        offer = undefined
        if (!yes || !found) return
        keep(found)
        // The phone lets this laptop in for good once it comes back.
        try { await read(await ask('GET', '/hello')) } catch (e) { keep(undefined); throw e }
      },
      unlink: async () => keep(undefined),
      async phoneHello() {
        try { return { near: true, stamp: JSON.parse(await read(await ask('GET', '/hello'))).stamp } } catch (e) { return { near: false, problem: e.message } }
      },
      async phoneAsk({ what, ids }) {
        const res = await ask('POST', '/ask', {}, JSON.stringify({ what, ids }))
        if (res.statusCode !== 200) { res.destroy(); throw new Error(FAR) }
        return { body: await read(res) }
      },
    },
  }
}
