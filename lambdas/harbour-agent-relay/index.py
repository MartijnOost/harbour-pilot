import json,os,re,time,hashlib,hmac,boto3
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
  q=json.loads(b);sy0=str(q['system']);us0=str(q['user']);fx0=str(q.get('fixed') or '');mt=max(100,min(int(q.get('max_tokens',3000)),8000))
  ef=q.get('effort') if q.get('effort') in ('low','medium','high') else None
  who=re.sub(r'[^a-z0-9-]','',str(q.get('agent') or '').lower())[:40] or 'unnamed'
  given=max(len(fx0)+len(us0),int(q.get('given') or 0))
 except Exception:return out(400,{'error':'bad request'})
 # "fixed" is the part of the input that stays the same from call to call. It goes first and is kept for five minutes, so it is not paid in full each time.
 sy=sy0[:8000];fx=fx0[:20000];us=us0[:20000-len(fx)]
 cut=len(sy)<len(sy0) or len(fx)+len(us)<given
 # Two budgets: "talk" is conversations with visitors and the team, everything else is the agents' own work.
 # "size": "small" keeps a conversation on its own budget and answers it with the smaller model.
 tk=q.get('tier')=='talk';E=os.environ;big=tk and q.get('size')!='small'
 # Each server has its own two budgets. The first Harbour keeps the counters it always had.
 own='' if srv==0 else '#'+ATI[srv][:8]
 # A copy can have a limit of its own for conversations: a workshop's explorer and agent use the larger model for an hour.
 talk=int((E.get('PER_DAY_TALK_COPY') if srv else '') or E.get('PER_DAY_TALK','200'))
 if bump(('agtalk#' if tk else 'agday#')+time.strftime('%Y-%m-%d')+own,172800)>(talk if tk else int(E['PER_DAY'])):return out(429,{'error':'limit'})
 content=([{'text':fx},{'cachePoint':{'type':'default'}}] if fx.strip() else [])+[{'text':us}]
 more={'additionalModelRequestFields':{'output_config':{'effort':ef}}} if ef else {}
 label=(E.get('LABEL_TALK') or E['LABEL']) if big else E['LABEL'];began=time.time()
 # One line per call, for the comparison of models. Sizes and counts only: never a word of what was asked or answered.
 def note(**k):print(json.dumps({'call':who,'model':label,'effort':ef,'server':srv,'seconds':round(time.time()-began,1),'chars_given':given,'chars_sent':len(fx)+len(us),'system_cut':len(sy)<len(sy0),**k}))
 try:
  r=BR.converse(modelId=(E.get('MODEL_TALK') or E['MODEL']) if big else E['MODEL'],system=[{'text':sy}],messages=[{'role':'user','content':content}],inferenceConfig={'maxTokens':mt},**more)
  t=''.join(x.get('text','') for x in r['output']['message'].get('content',[]))
 except Exception as x:note(failed=type(x).__name__);return out(502,{'error':'model','detail':str(x)[:200]})
 u=r.get('usage') or {};stop=r.get('stopReason')
 note(stop=stop,max_tokens=mt,tokens_in=u.get('inputTokens'),tokens_out=u.get('outputTokens'),cache_read=u.get('cacheReadInputTokens'),cache_write=u.get('cacheWriteInputTokens'))
 return out(200,{'text':t,'model':label,'usage':r.get('usage'),'stop':stop,'cut':stop=='max_tokens','input_cut':cut})
