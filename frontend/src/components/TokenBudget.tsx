export function TokenBudget({output,reasoning,cap,valid,finish}:{output?:number|null;reasoning?:number|null;cap?:number|null;valid?:number|null;finish?:string|null}){
  const total=Math.max(cap??0,output??0,1);
  const known=reasoning!=null && output!=null && reasoning<=output;
  return <section aria-label="Token budget"><svg role="img" aria-label="Recorded output composition" width="100%" height="12" viewBox="0 0 100 12" preserveAspectRatio="none">
    <rect width="100" height="12" fill="var(--raised)"/><rect width={100*(output??0)/total} height="12" fill="var(--steel)"/>
    {known && <rect width={100*reasoning/total} height="12" fill="var(--amber)"/>}</svg>
    <p>Reasoning {reasoning??'Unknown'} {known && output>0 && '('+(100*reasoning/output).toFixed(2)+'%)'} / Other output {known?output-reasoning:'Unknown'}</p>
    <p>Total output {output??'Unknown'} / Configured cap {cap??'Unknown'}</p><p>Valid calls {valid??'Unknown'} / Finish {finish??'Unknown'}</p></section>;
}
