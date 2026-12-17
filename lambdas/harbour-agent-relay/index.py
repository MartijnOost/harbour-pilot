import json,os,time,hashlib,hmac,boto3
# Model relay for the Harbour agents (tester, later shoppers and brand agents).
# Only a Harbour server gets in, recognised by the fingerprint of a key that only that server holds.
# ATI_KEY_SHA256 holds one fingerprint, or several with commas between them: the first Harbour first, then its copies.
T=boto3.resource('dynamodb').Table(os.environ['TABLE']);BR=boto3.client('bedrock-runtime')
ATI=[x.strip() for x in os.environ.get('ATI_KEY_SHA256','').split(',') if x.strip()]
def bump(k,ttl):
 r=T.update_item(Key={'k':k},UpdateExpression='ADD n :o SET t=:t',ExpressionAttributeValues={':o':1,':t':int(time.time())+ttl},ReturnValues='UPDATED_NEW')
 return int(r['Attributes']['n'])
def out(c,b):return{'statusCode':c,'headers':{'content-type':'application/json'},'body':json.dumps(b)}
def handler(e,ctx):
 h={k.lower():v for k,v in (e.get('headers') or {}).items()}
 k=h.get('x-ati-key','')
 d=hashlib.sha256(k.encode()).hexdigest() if k else ''
 srv=next((i for i,f in enumerate(ATI) if d and hmac.compare_digest(d,f)),-1)
 if srv<0:return out(403,{'error':'key'})
 b=e.get('body') or ''
 if len(b)>30000:return out(413,{'error':'too large'})
 try:
  q=json.loads(b);sy=str(q['system'])[:8000];us=str(q['user'])[:20000];mt=max(100,min(int(q.get('max_tokens',3000)),8000))
 except Exception:return out(400,{'error':'bad request'})
 # Two budgets: "talk" is conversations with visitors and the team, everything else is the agents' own work.
 tk=q.get('tier')=='talk';E=os.environ
 # Each server has its own two budgets. The first Harbour keeps the counters it always had.
 own='' if srv==0 else '#'+ATI[srv][:8]
 if bump(('agtalk#' if tk else 'agday#')+time.strftime('%Y-%m-%d')+own,172800)>int(E.get('PER_DAY_TALK','200') if tk else E['PER_DAY']):return out(429,{'error':'limit'})
 try:
  r=BR.converse(modelId=(E.get('MODEL_TALK') or E['MODEL']) if tk else E['MODEL'],system=[{'text':sy}],messages=[{'role':'user','content':[{'text':us}]}],inferenceConfig={'maxTokens':mt})
  t=''.join(x.get('text','') for x in r['output']['message'].get('content',[]))
 except Exception as x:return out(502,{'error':'model','detail':str(x)[:200]})
 return out(200,{'text':t,'model':(E.get('LABEL_TALK') or E['LABEL']) if tk else E['LABEL'],'usage':r.get('usage')})
