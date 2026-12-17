// All player-visible Finnish text. Each package owns its own file (fi-mine.js, fi-shop.js, fi-map.js, fi-ui.js, fi-menu.js, fi-net.js).
import mine from './fi-mine.js';
import shop from './fi-shop.js';
import map from './fi-map.js';
import ui from './fi-ui.js';
import menu from './fi-menu.js';
import net from './fi-net.js';
export default {
  // ---- materials
  'mat.soil': 'Multa', 'mat.sand': 'Hiekka', 'mat.clay': 'Savi', 'mat.gravel': 'Sora', 'mat.limestone': 'Kalkkikivi',
  'mat.granite': 'Graniitti', 'mat.coal': 'Kivihiili', 'mat.iron': 'Rautamalmi', 'mat.copper': 'Kuparimalmi', 'mat.tin': 'Tinamalmi',
  'mat.quartz': 'Kvartsi', 'mat.silver': 'Hopeamalmi', 'mat.bedrock': 'Peruskallio',
  'mat.gold': 'Luonnonkulta', 'mat.garnet': 'Granaatti', 'mat.soapstone': 'Vuolukivi', 'mat.slate': 'Liuske', 'mat.malachite': 'Malakiitti', 'mat.chalk': 'Liitu', 'mat.schist': 'Kiilleliuske',
  'mat.mud': 'Muta', 'mat.peat': 'Turve', 'mat.bogiron': 'Järvimalmi', 'mat.amber': 'Meripihka', 'mat.bogoak': 'Suotammi', 'mat.marble': 'Marmori', 'mat.lead': 'Lyijymalmi',
  'mat.zinc': 'Sinkkimalmi', 'mat.fluorite': 'Fluoriitti', 'mat.fossil': 'Fossiili', 'mat.redsand': 'Punahiekka', 'mat.sandstone': 'Hiekkakivi', 'mat.opal': 'Opaali',
  'mat.ash': 'Vulkaaninen tuhka', 'mat.basalt': 'Basaltti', 'mat.kimberlite': 'Kimberliitti', 'mat.ember': 'Hehkukivi', 'mat.chalcedony': 'Kalsedoni', 'mat.amethyst': 'Ametisti',
  'mat.obsidian': 'Obsidiaani', 'mat.ancient': 'Muinaiskivi', 'mat.topaz': 'Topaasi', 'mat.diamond': 'Timantti', 'mat.magma': 'Magma',
  'mat.snow': 'Lumi', 'mat.glacierIce': 'Jäätikköjää', 'mat.scheelite': 'Scheeliitti',
  'mat.nickel': 'Nikkelimalmi', 'mat.petrifiedWood': 'Kivettynyt puu', 'mat.cobalt': 'Kobolttimalmi', 'mat.jade': 'Jade', 'mat.platinum': 'Platina', 'mat.meteoricIron': 'Meteoriittirauta', 'mat.sapphire': 'Safiiri', 'mat.breccia': 'Breksia',
  'item.wood': 'Puu', 'item.rope': 'Köysi', 'item.dynamite': 'Dynamiitti',
  'rarity.Common': 'Tavallinen', 'rarity.Uncommon': 'Epätavallinen', 'rarity.Rare': 'Harvinainen', 'rarity.Epic': 'Eeppinen', 'rarity.Legendary': 'Legendaarinen',
  // ---- tools, builds, upgrades, relics
  'tool.pickaxe': 'Hakku', 'tool.shovel': 'Lapio', 'tool.axe': 'Kirves', 'tool.drill': 'Porakone', 'tool.jackhammer': 'Paineilmavasara', 'tool.dynamite': 'Räjähdyssarja', 'tool.hook': 'Koukku', 'tool.wedge': 'Kiila ja lekka', 'tool.scanner': 'Skanneri', 'tool.elevator': 'Hissi', 'gadget.scanner': 'Etsintäskanneri', 'gadget.thermometer': 'Lämpömittari', 'gadget.depthGauge': 'Syvyysmittari',
  'build.ladder': 'Tikkaat', 'build.platform': 'Puutaso', 'build.rope': 'Köysi', 'build.beacon': 'Majakka', 'build.elevator': 'Hissi', 'build.shaft': 'Hissikuilu',
  'up.pickPower': 'Hakun teho', 'up.pickSpeed': 'Hakun nopeus', 'up.shovelSpeed': 'Lapion nopeus', 'up.capacity': 'Repun koko',
  'up.drillBlade': 'Terä', 'up.drillCool': 'Jäähdytys', 'up.hammerTank': 'Säiliö', 'up.hammerWidth': 'Leveys', 'up.blastRadius': 'Säde', 'up.blastYield': 'Saanto', 'up.hookLen': 'Pituus', 'up.scanRange': 'Kantama', 'up.elevSpeed': 'Nopeus', 'up.wedgeDepth': 'Kiilan syvyys', 'up.swingPower': 'Lyöntivoima',
  'relic.lightPack': 'Höyhenreppu', 'relic.lightPack.desc': 'Reppu painaa 10 % vähemmän.',
  'relic.cheapLadder': 'Puusepän vasara', 'relic.cheapLadder.desc': 'Tikkaat ja tasot vievät puolet vähemmän puuta.',
  'relic.climber': 'Kiipeilijän hanskat', 'relic.climber.desc': 'Kiipeät 20 % nopeammin.',
  'relic.twinBeacon': 'Kaksoiskide', 'relic.twinBeacon.desc': 'Voit pitää kahta majakkaa ja valita, kumpaan menet.',
  ...mine, ...shop, ...map, ...ui, ...menu, ...net,
};
