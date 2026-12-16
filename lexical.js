const tokens=text=>{
  const out=[];
  for(const match of text.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|[^\p{Script=Han}\P{L}]+|[\p{N}]+/gu)){
    const word=match[0];
    if(/\p{Script=Han}/u.test(word)&&word.length>1){
      for(let index=0;index<word.length-1;index++)out.push(word.slice(index,index+2));
    }else out.push(word);
  }
  return out;
};

export function lexicalScorer(documents){
  const df=new Map(), perDoc=documents.map(text=>{
    const words=tokens(text), freq=new Map();
    for(const word of words)freq.set(word,(freq.get(word)??0)+1);
    for(const word of freq.keys())df.set(word,(df.get(word)??0)+1);
    return {freq,len:words.length};
  });
  const avg=perDoc.reduce((sum,row)=>sum+row.len,0)/Math.max(1,perDoc.length)||1;
  return query=>{
    const words=[...new Set(tokens(query))];
    return perDoc.map(({freq,len})=>words.reduce((sum,word)=>{
      const count=freq.get(word)??0, n=df.get(word)??0;
      return sum+Math.log1p((documents.length-n+0.5)/(n+0.5))*count*2.2/(count+1.2*(0.25+0.75*len/avg));
    },0));
  };
}

export function hybridRank(query,ranked){
  const lexical=lexicalScorer(ranked.map(entry=>entry.item.cue))(query);
  const fused=lexical.map((_score,index)=>1/(21+index));
  const lexicalOrder=Array.from(lexical.keys()).filter(index=>lexical[index]>0)
    .sort((first,second)=>lexical[second]-lexical[first]||first-second);
  lexicalOrder.forEach((index,rank)=>{fused[index]+=1/(21+rank);});
  return Array.from(ranked.keys()).sort((first,second)=>fused[second]-fused[first]||first-second).map(index=>ranked[index]);
}
