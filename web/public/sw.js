const cacheName='spicci-v1'
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName)
 const html=await fetch('/',{cache:'reload'})
 const assets=Array.from((await html.clone().text()).matchAll(/"(\/assets\/[^"]+)"/g),m=>m[1])
 await cache.addAll([...assets,'/192.png','/manifest.webmanifest'])
 await cache.put('/',html)
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('spicci-')&&key!==cacheName)await caches.delete(key)
 await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api'))return
 if(url.pathname==='/')event.respondWith(fetch(event.request).catch(()=>caches.match('/')))
 else if(url.pathname.startsWith('/assets/')||['/192.png','/manifest.webmanifest'].includes(url.pathname))event.respondWith((async()=>{
 const hit=await caches.match(event.request)
 if(hit)return hit
 const response=await fetch(event.request)
 if(response.ok)await (await caches.open(cacheName)).put(event.request,response.clone())
 return response
 })())
})
