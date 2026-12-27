import json,os,time,hashlib,hmac,urllib.request,urllib.error,boto3
T=boto3.resource('dynamodb').Table(os.environ['TABLE'])
ORIG={'https://transformaitive.nl','https://transformaitive.com','https://www.transformaitive.nl','https://www.transformaitive.com','https://transformaitive.be','https://www.transformaitive.be'}
# Second way in: an ATI server, recognised by the fingerprint of a key that only that server holds.
# ATI_KEY_SHA256 holds one fingerprint, or several with commas between them: the first Harbour first, then its copies.
ATI=[x.strip() for x in os.environ.get('ATI_KEY_SHA256','').split(',') if x.strip()]
def server(h):
 # Which server this is: 0 for the first Harbour, 1 and up for a copy, -1 for none of them.
 k=h.get('x-ati-key','')
 d=hashlib.sha256(k.encode()).hexdigest() if k else ''
 return next((i for i,f in enumerate(ATI) if d and hmac.compare_digest(d,f)),-1)
def bump(k,ttl):
 r=T.update_item(Key={'k':k},UpdateExpression='ADD n :o SET t=:t',ExpressionAttributeValues={':o':1,':t':int(time.time())+ttl},ReturnValues='UPDATED_NEW')
 return int(r['Attributes']['n'])
def out(c,b):return{'statusCode':c,'headers':{'content-type':'application/json'},'body':json.dumps(b)}
def handler(e,ctx):
 h={k.lower():v for k,v in (e.get('headers') or {}).items()}
 srv=server(h)
 if srv<0 and h.get('origin') not in ORIG:return out(403,{'error':'origin'})
 key=os.environ.get('TYPESAFE_API_KEY','').strip()
 if not key:return out(503,{'error':'not configured'})
 b=e.get('body') or ''
 if len(b)>24000:return out(413,{'error':'too large'})
 try:
  q=json.loads(b);st=q['state'];qs=q['questions']
  assert isinstance(qs,dict) and 0<len(qs)<=60 and all(v.get('type') in('noul','choice') for v in qs.values())
 except Exception:return out(400,{'error':'bad request'})
 ip=hashlib.sha256((e['requestContext']['http']['sourceIp']+os.environ['TABLE']).encode()).hexdigest()[:16];hr=int(time.time()//3600);day=time.strftime('%Y-%m-%d')
 # An ATI server is one address for all its visitors and limits them itself, so only a daily cap applies to it.
 # The sites, the first Harbour and each copy have a total of their own. A page is recognised by its origin, which a
 # caller can make up, so whoever uses up the sites' day leaves every Harbour as it was. The sites' part is taken out of
 # what the first Harbour and the sites had together (PER_DAY), so together they still cost no more than before.
 most=int(os.environ['PER_DAY']);site=min(most,int(os.environ.get('PER_DAY_SITE','1000')))
 dk='day#'+day+('#site' if srv<0 else '' if srv==0 else '#'+ATI[srv][:8]);cap=site if srv<0 else most-site if srv==0 else most
 if (srv<0 and bump('ip#%s#%d'%(ip,hr),7200)>int(os.environ['PER_IP_HOUR'])) or bump(dk,172800)>cap:return out(429,{'error':'limit'})
 body=json.dumps({'model':os.environ['MODEL'],'state':st if isinstance(st,str) else json.dumps(st),'questions':qs}).encode()
 r=urllib.request.Request(os.environ['URL'],data=body,headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'})
 try:
  with urllib.request.urlopen(r,timeout=20) as x:return out(200,json.loads(x.read()))
 except urllib.error.HTTPError as x:return out(502,{'error':'upstream','status':x.code,'detail':x.read()[:600].decode('utf-8','replace')})
 except Exception as x:return out(502,{'error':'upstream','detail':str(x)[:200]})
