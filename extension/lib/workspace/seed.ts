// Built-in translation styles and common English → Chinese glossaries, copied from
// the desktop app (crates/core/data/seed.json). Style prompts are sent to the model
// as written, so they stay in Chinese like the rest of the workspace prompts.

export interface BuiltinStyle {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
}

export interface CommonGlossarySeed {
  id: string;
  name: string;
  nameZh: string;
  /** One `source|target` pair per line. */
  entries: string;
}

export const BUILTIN_STYLES: readonly BuiltinStyle[] = [
  { id: "builtin:default", name: "标准", emoji: "🎯", prompt: "" },
  { id: "builtin:formal", name: "正式", emoji: "🎩", prompt: "使用正式、规范的书面语，措辞严谨得体。" },
  { id: "builtin:casual", name: "口语", emoji: "💬", prompt: "使用自然的口语化表达，轻松亲切。" },
  { id: "builtin:academic", name: "学术", emoji: "🎓", prompt: "使用学术论文风格，术语准确，句式严谨客观。" },
  { id: "builtin:literary", name: "文学", emoji: "📖", prompt: "使用文学化的优美表达，注重意境与修辞。" },
  { id: "builtin:business", name: "商务", emoji: "💼", prompt: "使用专业的商务沟通风格，简洁礼貌。" },
  { id: "builtin:concise", name: "简洁", emoji: "✂️", prompt: "译文尽量简洁精炼，去除冗余表达。" },
];

export const COMMON_GLOSSARY_SEEDS: readonly CommonGlossarySeed[] = [
  { id: "medicine", name: "Medical", nameZh: "医学", entries: "hypertension|高血压\ndiabetes mellitus|糖尿病\nmyocardial infarction|心肌梗死\nstroke|中风\nanesthesia|麻醉\nantibiotic|抗生素\nchemotherapy|化疗\nbiopsy|活检\ninflammation|炎症\nimmune system|免疫系统\nvaccine|疫苗\nhemoglobin|血红蛋白\ncholesterol|胆固醇\npneumonia|肺炎\nMRI|磁共振成像\ndialysis|透析\nallergy|过敏\nsymptom|症状" },
  { id: "law", name: "Legal", nameZh: "法学", entries: "plaintiff|原告\ndefendant|被告\njurisdiction|管辖权\ncontract|合同\ntort|侵权行为\narbitration|仲裁\ninjunction|禁令\nstatute|成文法\nappeal|上诉\nverdict|判决\nliability|责任\nintellectual property|知识产权\nbreach of contract|违约\nburden of proof|举证责任\nprecedent|判例\nnegligence|过失\ntestimony|证词\ndue process|正当程序" },
  { id: "economics", name: "Economics", nameZh: "经济学", entries: "inflation|通货膨胀\nGDP|国内生产总值\nsupply and demand|供求关系\nmonetary policy|货币政策\nfiscal policy|财政政策\nrecession|经济衰退\nelasticity|弹性\nopportunity cost|机会成本\nmonopoly|垄断\ninterest rate|利率\nmarginal utility|边际效用\ntrade deficit|贸易逆差\nequilibrium|均衡\nunemployment rate|失业率\ncomparative advantage|比较优势\ndeflation|通货紧缩" },
  { id: "commerce", name: "Trade", nameZh: "商贸", entries: "letter of credit|信用证\nbill of lading|提单\ninvoice|发票\ntariff|关税\nFOB|离岸价\nCIF|到岸价\ncustoms clearance|清关\nconsignment|寄售\nwholesale|批发\nretail|零售\npurchase order|采购订单\nshipment|装运\nquotation|报价\npayment terms|付款条件\nfree trade zone|自由贸易区\nexporter|出口商\nimporter|进口商\npacking list|装箱单" },
  { id: "computer", name: "Computer", nameZh: "计算机", entries: "algorithm|算法\ndatabase|数据库\noperating system|操作系统\ncompiler|编译器\nAPI|应用程序接口\nbandwidth|带宽\ncache|缓存\nencryption|加密\nfirewall|防火墙\nframework|框架\nmiddleware|中间件\nkernel|内核\ncloud computing|云计算\nmachine learning|机器学习\nneural network|神经网络\nrepository|代码仓库\nthread|线程\ndeadlock|死锁" },
  { id: "psychology", name: "Psychology", nameZh: "心理学", entries: "cognitive dissonance|认知失调\nunconscious|无意识\nconditioning|条件反射\nself-esteem|自尊\nattachment|依恋\npersonality disorder|人格障碍\nanxiety|焦虑\ndepression|抑郁症\nmotivation|动机\nemotional intelligence|情商\nconfirmation bias|确认偏误\nplacebo effect|安慰剂效应\nworking memory|工作记忆\nbehaviorism|行为主义\npsychotherapy|心理治疗\nempathy|共情\ndefense mechanism|防御机制" },
  { id: "philosophy", name: "Philosophy", nameZh: "哲学", entries: "epistemology|认识论\nontology|本体论\nmetaphysics|形而上学\nethics|伦理学\nexistentialism|存在主义\nempiricism|经验主义\nrationalism|理性主义\nutilitarianism|功利主义\ndialectic|辩证法\ncategorical imperative|绝对命令\nphenomenology|现象学\nnihilism|虚无主义\nskepticism|怀疑论\nfree will|自由意志\na priori|先验\ndeterminism|决定论\nhermeneutics|诠释学" },
  { id: "chemistry", name: "Chemistry", nameZh: "化学", entries: "molecule|分子\ncatalyst|催化剂\ncovalent bond|共价键\nelectron|电子\noxidation|氧化\nperiodic table|元素周期表\nisotope|同位素\nsolvent|溶剂\ntitration|滴定\nion|离子\npolymer|聚合物\nreagent|试剂\nacid|酸\nbase|碱\nenzyme|酶\norganic compound|有机化合物\nprecipitate|沉淀\nelectrolyte|电解质" },
  { id: "physics", name: "Physics", nameZh: "物理", entries: "momentum|动量\nvelocity|速度\nacceleration|加速度\nentropy|熵\nquantum mechanics|量子力学\nwavelength|波长\nelectromagnetic field|电磁场\nrelativity|相对论\nphoton|光子\nthermodynamics|热力学\nkinetic energy|动能\ngravitational force|引力\nsuperconductor|超导体\ntorque|力矩\nrefraction|折射\nfrequency|频率\nblack hole|黑洞\nnuclear fission|核裂变" },
  { id: "machinery", name: "Mechanical", nameZh: "机械", entries: "bearing|轴承\ngear|齿轮\nshaft|轴\nhydraulic cylinder|液压缸\nflange|法兰\nlathe|车床\nmilling machine|铣床\ntorque|扭矩\nvalve|阀门\npiston|活塞\nwelding|焊接\nCNC machining|数控加工\ntolerance|公差\nfastener|紧固件\ntransmission|变速器\npump|泵\nspindle|主轴\ncoupling|联轴器" },
  { id: "design", name: "Art Design", nameZh: "艺术设计", entries: "typography|字体排印\nlayout|版式\ncolor palette|调色板\ncomposition|构图\ncontrast|对比度\nwireframe|线框图\nprototype|原型\nvector graphics|矢量图形\nkerning|字距调整\nwhitespace|留白\ngradient|渐变\ngrid system|栅格系统\nmood board|情绪板\nillustration|插画\nuser interface|用户界面\nbrand identity|品牌形象\nsaturation|饱和度\ntexture|纹理" },
  { id: "ao3-us", name: "American Comics", nameZh: "经典美漫", entries: "Superman|超人\nBatman|蝙蝠侠\nSpider-Man|蜘蛛侠\nAvengers|复仇者联盟\nIron Man|钢铁侠\nCaptain America|美国队长\nThor|雷神\nHulk|绿巨人\nBlack Widow|黑寡妇\nWolverine|金刚狼\nX-Men|X战警\nGotham|哥谭\nJoker|小丑\nWonder Woman|神奇女侠" },
  { id: "ao3-uk", name: "British Fantasy", nameZh: "英伦奇幻", entries: "Harry Potter|哈利·波特\nHogwarts|霍格沃茨\nHermione Granger|赫敏·格兰杰\nRon Weasley|罗恩·韦斯莱\nDumbledore|邓布利多\nVoldemort|伏地魔\nSlytherin|斯莱特林\nGryffindor|格兰芬多\nHufflepuff|赫奇帕奇\nRavenclaw|拉文克劳\nSherlock Holmes|夏洛克·福尔摩斯\nDoctor Who|神秘博士\nMiddle-earth|中土世界\nGandalf|甘道夫\nNarnia|纳尼亚" },
  { id: "ao3-jp", name: "Japanese Manga", nameZh: "经典日漫", entries: "Naruto|火影忍者\nOne Piece|海贼王\nDragon Ball|龙珠\nAttack on Titan|进击的巨人\nDetective Conan|名侦探柯南\nDoraemon|哆啦A梦\nSailor Moon|美少女战士\nDeath Note|死亡笔记\nBleach|死神\nFullmetal Alchemist|钢之炼金术师\nDemon Slayer|鬼灭之刃\nJujutsu Kaisen|咒术回战\nHaikyuu|排球少年\nHunter x Hunter|全职猎人" },
  { id: "ao3-kr", name: "Korean Webtoon", nameZh: "唯美韩漫", entries: "webtoon|条漫\nmanhwa|韩国漫画\nSolo Leveling|我独自升级\nTower of God|神之塔\nLookism|外貌至上主义\nNoblesse|贵族\nSweet Home|甜蜜家园\nTrue Beauty|女神降临\nchaebol|财阀\noppa|欧巴\nunnie|姐姐\nsunbae|前辈\nhoobae|后辈\nHallyu|韩流\nhanbok|韩服" },
  { id: "ao3-cn", name: "Chinese Xianxia", nameZh: "国风仙侠", entries: "cultivation|修炼\nimmortal|仙人\nqi|灵气\nDao|道\ngolden core|金丹\nNascent Soul|元婴\nsect|宗门\nsenior brother|师兄\njunior sister|师妹\nmaster|师尊\nheavenly tribulation|天劫\nspiritual root|灵根\ndemon cultivator|魔修\nsword cultivator|剑修\nascension|飞升\ninner demon|心魔" },
  { id: "ao3-game", name: "Popular Games", nameZh: "热门游戏", entries: "Genshin Impact|原神\nHonkai: Star Rail|崩坏：星穹铁道\nLeague of Legends|英雄联盟\nMinecraft|我的世界\nThe Legend of Zelda|塞尔达传说\nPokémon|宝可梦\nElden Ring|艾尔登法环\nThe Witcher|巫师\nDota 2|刀塔2\nOverwatch|守望先锋\nFinal Fantasy|最终幻想\nStardew Valley|星露谷物语\nAnimal Crossing|动物森友会\nFortnite|堡垒之夜" },
];
