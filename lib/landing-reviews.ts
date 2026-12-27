// Existing, already-published landing screenshots. Never substitute original/private photos.
export const LANDING_REVIEWS = [
  { src: "/landing/reviews/review-01.webp", width: 935, height: 178, excerpt: "여자분들 먼저 용기내세요!!!" },
  { src: "/landing/reviews/review-02.webp", width: 751, height: 397, excerpt: "제가 그 주인공이 될줄은 몰랐습니다" },
  { src: "/landing/reviews/review-03.webp", width: 1440, height: 532, excerpt: "복 많이 받으세요 꾸벅" },
  { src: "/landing/reviews/review-04.webp", width: 1440, height: 569, excerpt: "첨엔 조금 걱정했는데 좋은사람같아요!" },
  { src: "/landing/reviews/review-05.webp", width: 735, height: 291, excerpt: "지방 살아도 이게 되네요 ㅜㅜ" },
  { src: "/landing/reviews/review-06.webp", width: 1080, height: 263, excerpt: "이게 진짜 가능한거였습니까 형님" },
  { src: "/landing/reviews/review-07.webp", width: 961, height: 496, excerpt: "용기내 입양했습니다!" },
  { src: "/landing/reviews/review-08.webp", width: 946, height: 370, excerpt: "마음에 맞는 사람을 만나게 됐습니다!!" },
  { src: "/landing/reviews/review-09.webp", width: 812, height: 585, excerpt: "그 후에 사귀게 되었어요!" },
  { src: "/landing/reviews/review-10.webp", width: 888, height: 370, excerpt: "찐 이상형을 처음으로 만났어요..!" },
] as const;

// Small set: about 80 KiB total, reused for thumbnails and the enlarged view.
export const SIGNUP_REVIEWS = [LANDING_REVIEWS[5], LANDING_REVIEWS[1], LANDING_REVIEWS[7]];
