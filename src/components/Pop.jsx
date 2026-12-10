import { useState } from 'react';

// 値が変わったときだけ、その数字を一瞬ふくらませる（○✕がどのカードに入ったかを目で追えるように）
// 最初に描くときは動かさない。並べ替えでは値が変わらないので動かない
export default function Pop({ value, className = '', children }) {
  const [prev, setPrev] = useState(value);
  const [count, setCount] = useState(0);
  if (prev !== value) {
    setPrev(value);
    setCount(count + 1);
  }
  return (
    <span key={count} className={`inline-block ${count > 0 ? 'score-pop' : ''} ${className}`}>
      {children ?? value}
    </span>
  );
}
