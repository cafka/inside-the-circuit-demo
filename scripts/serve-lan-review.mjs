// Optional TLS transport for a private same-LAN review. No app logic or assets.
// Supply a locally trusted certificate; never commit a certificate's private key.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
const [certificate,key,listenPort,upstreamPort,allowedHost]=process.argv.slice(2);
if(!certificate||!key||!allowedHost||![listenPort,upstreamPort].every(p=>/^\d+$/.test(p)&&+p>1023&&+p<65536))throw Error('usage: certificate key listen-port upstream-port exact-host:port');
const server=https.createServer({cert:fs.readFileSync(certificate),key:fs.readFileSync(key)},(req,res)=>{
 if(req.headers.host!==allowedHost){res.writeHead(403);res.end('Invalid host');return;}
 const upstream=http.request({hostname:'127.0.0.1',port:+upstreamPort,path:req.url,method:req.method,headers:req.headers},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
 upstream.on('error',()=>{if(!res.headersSent)res.writeHead(503);res.end('Review server unavailable');});req.pipe(upstream);
});
server.listen(+listenPort,'0.0.0.0',()=>console.log('LAN review: https://'+allowedHost));
