import json,os,time,hashlib,hmac,urllib.request,urllib.error,boto3
T=boto3.resource('dynamodb').Table(os.environ['TABLE'])
ORIG={'https://transformaitive.nl','https://transformaitive.com','https://www.transformaitive.nl','https://www.transformaitive.com','https://transformaitive.be','https://www.transformaitive.be'}
# Second way in: the ATI server, recognised by the fingerprint of a key that only that server holds.
ATI=os.environ.get('ATI_KEY_SHA256','').strip()
def server(h):
 k=h.get('x-ati-key','')
 return bool(ATI and k) and hmac.compare_digest(hashlib.sha256(k.encode()).hexdigest(),ATI)
def bump(k,ttl):
 r=T.update_item(Key={'k':k},UpdateExpression='ADD n :o SET t=:t',ExpressionAttributeValues={':o':1,':t':int(time.time())+ttl},ReturnValues='UPDATED_NEW')
 return int(r['Attributes']['n'])
def out(c,b):return{'statusCode':c,'headers':{'content-type':'application/json'},'body':json.dumps(b)}
def handler(e,ctx):
 h={k.lower():v for k,v in (e.get('headers') or {}).items()}
 srv=server(h)
 if not srv and h.get('origin') not in ORIG:return out(403,{'error':'origin'})
 key=os.environ.get('TYPESAFE_API_KEY','').strip()
 if not key:return out(503,{'error':'not configured'})
 b=e.get('body') or ''
 if len(b)>24000:return out(413,{'error':'too large'})
 try:
  q=json.loads(b);st=q['state'];qs=q['questions']
  assert isinstance(qs,dict) and 0<len(qs)<=60 and all(v.get('type') in('noul','choice') for v in qs.values())
 except Exception:return out(400,{'error':'bad request'})
 ip=hashlib.sha256((e['requestContext']['http']['sourceIp']+os.environ['TABLE']).encode()).hexdigest()[:16];hr=int(time.time()//3600);day=time.strftime('%Y-%m-%d')
 # The ATI server is one address for all its visitors and limits them itself, so only the daily cap applies to it.
 if (not srv and bump('ip#%s#%d'%(ip,hr),7200)>int(os.environ['PER_IP_HOUR'])) or bump('day#'+day,172800)>int(os.environ['PER_DAY']):return out(429,{'error':'limit'})
 body=json.dumps({'model':os.environ['MODEL'],'state':st if isinstance(st,str) else json.dumps(st),'questions':qs}).encode()
 r=urllib.request.Request(os.environ['URL'],data=body,headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'})
 try:
  with urllib.request.urlopen(r,timeout=20) as x:return out(200,json.loads(x.read()))
 except urllib.error.HTTPError as x:return out(502,{'error':'upstream','status':x.code,'detail':x.read()[:600].decode('utf-8','replace')})
 except Exception as x:return out(502,{'error':'upstream','detail':str(x)[:200]})
