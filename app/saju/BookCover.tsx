import Image from "next/image";
import cover from "./jimnyang-saju.webp";
import css from "./saju.module.css";

const pages = [
  ["나의 연애", "첫눈에 끌리는 사람과 곁에 두면 편한 사람"],
  ["결혼과 일상", "서운한 마음을 푸는 법과 함께 사는 모습"],
  ["인연의 시기", "월별 연애운 12개월과 앞으로 3년의 흐름"],
];

export default function BookCover() {
  return (
    <div className={css.book}>
      <header className={css.cover}>
        <Image src={cover} alt="" preload sizes="(max-width: 620px) 100vw, 530px" placeholder="blur" />
        <div>
          <p>짐냥이의 연애·결혼 사주</p>
          <h1>나는 누구와<br />오래갈까?</h1>
        </div>
      </header>
      <ol className={css.contents} aria-label="풀이에 담긴 내용">
        {pages.map(([title, body], i) => (
          <li key={title}>
            <span aria-hidden="true">0{i+1}</span>
            <div><h2>{title}</h2><p>{body}</p></div>
          </li>
        ))}
      </ol>
    </div>
  );
}
