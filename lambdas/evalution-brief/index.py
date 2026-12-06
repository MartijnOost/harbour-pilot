import json,os,time,hashlib,boto3
T=boto3.resource('dynamodb').Table(os.environ['TABLE']);BR=boto3.client('bedrock-runtime')
ORIG={'https://transformaitive.nl','https://transformaitive.com','https://www.transformaitive.nl','https://www.transformaitive.com','https://transformaitive.be','https://www.transformaitive.be'}
TW={'none':'No twist.','unknown':'Also ask for one thing the catalogue does not offer; invent it yourself.','contradiction':'Contradict yourself about one item: ask for it and also rule it out.','hedge':'Make one item optional or uncertain.','flagoff':'Ask for one item that needs a feature your brand does not have: %s.','vague':'Be vague about what one item should contain.','specific':'Be specific about which deals, recipes or products to show.'}
ST={'terse':'Terse, a few words per item.','chatty':'Chatty and informal.','list':'A comma-separated list after a few words of intro.','formal':'Formal, like a ticket.'}
SYS="""You are a product owner on a brand team of a retail chain, writing a brief to the shared app platform team for your grocery app's home screen. Write it in your own words, as a real person would: at most 45 words, plain text, no headings, no greeting, no sign-off. Ask for 3-6 things, mostly from catalogue_shows; never mention layout basics such as a header, top bar, search, footer, headings or empty states. Follow the twist and the style exactly. Reply with only the brief text."""
def bump(k,ttl):
 r=T.update_item(Key={'k':k},UpdateExpression='ADD n :o SET t=:t',ExpressionAttributeValues={':o':1,':t':int(time.time())+ttl},ReturnValues='UPDATED_NEW')
 return int(r['Attributes']['n'])
def out(c,b):return{'statusCode':c,'headers':{'content-type':'application/json'},'body':json.dumps(b)}
def handler(e,ctx):
 h={k.lower():v for k,v in (e.get('headers') or {}).items()}
 if h.get('origin') not in ORIG:return out(403,{'error':'origin'})
 b=e.get('body') or ''
 if len(b)>4000:return out(413,{'error':'too large'})
 try:
  q=json.loads(b);tw=q['twist'];st=q['style'];assert tw in TW and st in ST
  cat=[str(x)[:60] for x in q['catalogue']][:25];off=[str(x)[:20] for x in q.get('disabled',[])][:8];bn=str(q['brand'])[:30]
 except Exception:return out(400,{'error':'bad request'})
 ip=hashlib.sha256((e['requestContext']['http']['sourceIp']+os.environ['TABLE']).encode()).hexdigest()[:16]
 if bump('br#%s#%d'%(ip,int(time.time()//3600)),7200)>int(os.environ['PER_IP_HOUR']) or bump('brday#'+time.strftime('%Y-%m-%d'),172800)>int(os.environ['PER_DAY']):return out(429,{'error':'limit'})
 twist=TW[tw]%(', '.join(off) or 'none') if tw=='flagoff' else TW[tw]
 u=json.dumps({'brand':bn,'catalogue_shows':cat,'twist':twist,'style':ST[st],'seed':q.get('seed',0)})
 try:
  r=BR.converse(modelId=os.environ['MODEL'],system=[{'text':SYS}],messages=[{'role':'user','content':[{'text':u}]}],inferenceConfig={'maxTokens':3000})
  t=''.join(x.get('text','') for x in r['output']['message'].get('content',[]));br=t.strip().strip('"').strip()
  assert 10<len(br)<600,'len %d stop %s: %s'%(len(br),r.get('stopReason'),br[:150])
 except Exception as x:return out(502,{'error':'model','detail':str(x)[:200]})
 return out(200,{'brief':br,'model':os.environ['LABEL']})
