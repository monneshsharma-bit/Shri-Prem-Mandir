export type AppLanguage = 'en' | 'hi';

export function t(lang: AppLanguage, en: string, hi: string): string {
  return lang === 'hi' ? hi : en;
}

export const NAV_LABELS: Record<string, { en: string; hi: string }> = {
  '/': { en: 'Home', hi: 'मुख्य पृष्ठ' },
  '/about': { en: 'About Temple', hi: 'मंदिर परिचय' },
  '/deities': { en: 'Deities Darshan', hi: 'देवी-देवता दर्शन' },
  '/pooja': { en: 'Online Pooja', hi: 'ऑनलाइन पूजा' },
  '/aarti': { en: 'Online Aarti', hi: 'ऑनलाइन आरती' },
  '/live-darshan': { en: 'Live Darshan', hi: 'लाइव दर्शन' },
  '/gallery': { en: 'Photo Gallery', hi: 'फोटो गैलरी' },
  '/videos': { en: 'Video Gallery', hi: 'वीडियो गैलरी' },
  '/donate': { en: 'Online Donation', hi: 'ऑनलाइन दान' },
  '/festivals': { en: 'Festivals & Events', hi: 'पर्व एवं उत्सव' },
  '/contact': { en: 'Contact Us', hi: 'संपर्क करें' },
  '/admin': { en: 'Admin Dashboard', hi: 'एडमिन डैशबोर्ड' },
  '/login': { en: 'Admin Login', hi: 'एडमिन लॉगिन' },
  '/account': { en: 'Account Settings', hi: 'खाता सेटिंग्स' },
};

export const DEITY_HI_MAP: Record<
  string,
  { title: string; description: string; specialDay: string; aartiTiming: string }
> = {
  'hanuman-ji': {
    title: 'संकट मोचन एवं भक्ति के साक्षात स्वरूप',
    description:
      'पवित्र सिंदूर और गेंदे की माला से सुशोभित श्री हनुमान जी महाराज भक्तों को निर्भय बल, अटल भक्ति और सभी संकटों से मुक्ति प्रदान करते हैं। प्रत्येक मंगलवार एवं शनिवार को विशेष चोला व सुंदरकांड पाठ होता है।',
    specialDay: 'मंगलवार एवं शनिवार',
    aartiTiming: 'प्रातः 06:30 एवं सायं 07:30 बजे',
  },
  'lord-shiva': {
    title: 'महादेव — शांति एवं मोक्ष के दाता',
    description:
      'गर्भगृह के केंद्र में विराजमान पावन शिवलिंग का प्रतिदिन पवित्र जल, पंचामृत और बिल्वपत्र से अभिषेक किया जाता है। नित्य रुद्राभिषेक एवं महामृत्युंजय जाप से परम शांति और शिव कृपा प्राप्त होती है।',
    specialDay: 'सोमवार एवं प्रदोष',
    aartiTiming: 'प्रातः 05:45 एवं सायं 07:00 बजे',
  },
  'radha-krishna': {
    title: 'अनंत दिव्य प्रेम एवं प्रेम-भक्ति स्वरूप',
    description:
      'राजसी मैरून व केसरिया रेशमी पोशाक, बांसुरी और मोरमुकुट धारण किए श्री राधा कृष्ण भक्तों के हृदय में प्रेम-भक्ति, पारिवारिक सद्भाव और संकीर्तन का आनंद भरते हैं।',
    specialDay: 'बुधवार एवं एकादशी',
    aartiTiming: 'प्रातः 07:00 एवं सायं 07:15 बजे',
  },
  'maa-durga': {
    title: 'आदि शक्ति — करुणामयी रक्षक माता',
    description:
      'बनारसी लाल वस्त्र और गुड़हल के पुष्पों से अलंकृत माँ दुर्गा भक्तों को अभय, साहस और सद्बुद्धि प्रदान करती हैं। नवरात्रि अष्टमी हवन और देवी सूक्तम अत्यंत भक्तिभाव से संपन्न होता है।',
    specialDay: 'शुक्रवार एवं अष्टमी',
    aartiTiming: 'प्रातः 06:15 एवं सायं 07:45 बजे',
  },
  'shani-dev': {
    title: 'धर्म, न्याय एवं कर्मफल के अधिष्ठाता',
    description:
      'निष्पक्ष न्याय के देवता श्री शनि देव की पूजा प्रत्येक शनिवार को तिल के तेल, काले तिल और नीले पुष्पों से की जाती है जिससे जीवन में अनुशासन, स्पष्टता व सुरक्षा मिलती है।',
    specialDay: 'शनिवार',
    aartiTiming: 'प्रातः 06:45 एवं रात्रि 08:00 बजे',
  },
  'lord-vishnu': {
    title: 'श्री हरि — सृष्टि के पालनहार',
    description:
      'शंख, सुदर्शन चक्र, गदा एवं पद्म धारण करने वाले भगवान विष्णु धर्म और शुभ समृद्धि के संरक्षक हैं। घर-परिवार की सुख-शांति हेतु श्री सत्यनारायण कथा एवं सहस्रनाम अर्चना की जाती है।',
    specialDay: 'गुरुवार एवं एकादशी',
    aartiTiming: 'प्रातः 07:15 एवं सायं 07:30 बजे',
  },
  'shyam-baba': {
    title: 'हारे का सहारा — असीम कृपा के स्वामी',
    description:
      'भक्तों के सच्चे रखवाले श्री खाटू श्याम बाबा प्रत्येक विनम्र प्रार्थना को स्वीकार कर जीवन में आशा, समृद्धि और एकादशी भजन-कीर्तन की कृपा बरसाते हैं।',
    specialDay: 'शुक्ल एकादशी',
    aartiTiming: 'प्रातः 07:30 एवं रात्रि 08:15 बजे',
  },
  'lord-parshuram': {
    title: 'षष्ठ अवतार — शौर्य, ज्ञान एवं धर्म के प्रतीक',
    description:
      'चिरंजीवी ऋषि-योद्धा भगवान परशुराम वेदाध्ययन और निर्भीक न्याय के अद्भुत संगम हैं, जो भक्तों को धर्मनिष्ठ साहस और सदाचार की प्रेरणा देते हैं।',
    specialDay: 'अक्षय तृतीया',
    aartiTiming: 'प्रातः 06:30 एवं सायं 07:00 बजे',
  },
  'ram-darbar': {
    title: 'मर्यादा पुरुषोत्तम — सत्य एवं धर्म के आदर्श',
    description:
      'प्रभु श्री राम, माता सीता और श्री लक्ष्मण जी का पावन श्री राम दरबार सत्य, करुणा और पारिवारिक मर्यादा का शाश्वत आदर्श है, जहाँ नित्य श्री रामचरितमानस चौपाइयों का गान होता है।',
    specialDay: 'राम नवमी एवं रविवार',
    aartiTiming: 'प्रातः 06:45 एवं सायं 07:30 बजे',
  },
};

export const POOJA_HI_MAP: Record<string, { name: string; duration: string }> = {
  'Mangala Sankalp Archana': { name: 'मंगला संकल्प अर्चना', duration: '25 मिनट' },
  'Rudrabhishekam & Bilva Seva': { name: 'रुद्राभिषेक एवं बिल्व सेवा', duration: '45 मिनट' },
  'Hanuman Sindoor Chola Seva': { name: 'श्री हनुमान सिंदूर चोला सेवा', duration: '40 मिनट' },
  'Sundarkand Samuhik Path': { name: 'सुंदरकांड सामूहिक पाठ', duration: '90 मिनट' },
  'Shri Satyanarayan Katha': { name: 'श्री सत्यनारायण व्रत कथा', duration: '90 मिनट' },
  'Navagraha & Shani Tailabhishek': { name: 'नवग्रह एवं शनि तैलाभिषेक', duration: '45 मिनट' },
  'Maa Durga Chandi Havan': { name: 'माँ दुर्गा चंडी हवन', duration: '120 मिनट' },
  'Full Day Annadaan & Bhog Seva': { name: 'पूर्ण दिवसीय अन्नदान एवं भोग सेवा', duration: 'पूर्ण दिवस' },
};

export const AARTI_HI_MAP: Record<string, { description: string; timing: string }> = {
  'mangala-aarti': {
    description: 'वैदिक मंत्रों, शंखनाद एवं पंचामृत स्नान के साथ प्रातःकालीन जागरण आरती।',
    timing: 'प्रातः 05:30 – 06:15 बजे',
  },
  'shringar-aarti': {
    description: 'सभी नौ देवताओं का ताजे पुष्पों से दिव्य श्रृंगार एवं राजभोग अर्पण।',
    timing: 'प्रातः 08:00 – 08:45 बजे',
  },
  'sandhya-aarti': {
    description: 'पीतल के दीपों, नगाड़ों और मंदिर घंटियों के साथ भव्य संध्या महा आरती।',
    timing: 'सायं 07:00 – 08:45 बजे',
  },
  'festival-maha-aarti': {
    description: 'महाशिवरात्रि, हनुमान जयंती, जन्माष्टमी एवं नवरात्रि पर 108 दीपों की महा आरती।',
    timing: 'एकादशी, पूर्णिमा एवं उत्सव रात्रि',
  },
};

export const FESTIVAL_HI_MAP: Record<
  string,
  { category: string; description: string; time: string }
> = {
  'hanuman-jayanti': {
    category: 'प्रमुख महोत्सव',
    time: 'प्रातः 05:30 – रात्रि 10:00 बजे',
    description:
      'माताजी पार्क में अखंड रामचरितमानस पाठ, 108 सुंदरकांड पारायण, छप्पन भोग एवं महाप्रसाद वितरण।',
  },
  mahashivratri: {
    category: 'रात्रि जागरण',
    time: 'सायं 06:00 – प्रातः 05:00 बजे',
    description:
      'पवित्र शिवलिंग का चार प्रहर पंचामृत, बेलपत्र एवं वैदिक रुद्री पाठ के साथ रात्रि रुद्राभिषेक।',
  },
  janmashtami: {
    category: 'मध्यरात्रि दर्शन',
    time: 'सायं 06:00 – रात्रि 12:30 बजे',
    description: 'भक्तिमय भजन संध्या, श्री राधा कृष्ण झूलनोत्सव एवं मध्यरात्रि जन्मोत्सव महा आरती।',
  },
  'shardiya-navaratri': {
    category: 'नवदिवसीय पर्व',
    time: 'प्रातः 06:00 – रात्रि 09:00 बजे',
    description: 'नौ दिनों तक दुर्गा सप्तशती पाठ, कन्या पूजन एवं पूर्णाहुति महा हवन।',
  },
};

export const DONATION_PURPOSE_HI_MAP: Record<string, string> = {
  'Mandir Nirman & Renovation Seva': 'मंदिर निर्माण एवं जीर्णोद्धार सेवा',
  'Nitya Annadaan & Prasad Seva': 'नित्य अन्नदान एवं महाप्रसाद सेवा',
  'Deity Shringar & Aarti Samagri': 'देवी-देवता श्रृंगार एवं आरती सामग्री',
  'Gau Seva & Sanctuary Care': 'गौ सेवा एवं मंदिर प्रांगण संरक्षण',
  'Vedic Pathshala & Festival Utsav': 'वैदिक पाठशाला एवं पर्व महोत्सव सेवा',
};

export const PAYMENT_CHANNEL_HI_MAP: Record<
  string,
  { label: string; detail: string }
> = {
  UPI: { label: 'यूपीआई (भीम / कोई भी UPI ऐप)', detail: 'त्वरित UPI कलेक्ट एवं QR प्रणाली' },
  'Google Pay': { label: 'गूगल पे (Google Pay)', detail: 'GPay UPI सुरक्षित चैनल' },
  PhonePe: { label: 'फ़ोनपे (PhonePe)', detail: 'PhonePe UPI गेटवे चैनल' },
  Paytm: { label: 'पेटीएम (Paytm)', detail: 'Paytm मर्चेंट गेटवे एवं वॉलेट' },
  Card: { label: 'डेबिट / क्रेडिट कार्ड', detail: 'RuPay, Visa एवं Mastercard (3DS सत्यापित)' },
};

export const DEFAULT_SETTINGS_HI = {
  tagline: 'शाश्वत भक्ति, वैदिक पूजा एवं पावन दर्शन का दिव्य धाम',
  location: 'माताजी पार्क, दबौली, उत्तर प्रदेश, भारत',
  welcomeTitle: 'श्री प्रेम मंदिर, दबौली में आपका हार्दिक स्वागत है',
  welcomeMessage:
    'माताजी पार्क, दबौली, उत्तर प्रदेश में स्थित श्री प्रेम मंदिर की पावन आध्यात्मिक शांति का अनुभव करें। सनातन धर्म, नित्य वैदिक आरती और निस्वार्थ सेवा को समर्पित यह मंदिर विश्व भर के श्रद्धालुओं का ऑनलाइन दर्शन, संकल्प पूजा एवं सत्संग के लिए स्वागत करता है।',
  aboutHistory:
    'श्री प्रेम मंदिर माताजी पार्क, दबौली, उत्तर प्रदेश में सनातन वैदिक परंपरा का एक पावन केंद्र है। शास्त्रीय उत्तर भारतीय नागर मंदिर शिल्प के प्रति श्रद्धा से निर्मित इस मंदिर में नौ पवित्र गर्भगृह स्थित हैं, जहाँ पारंपरिक वैदिक आचार्यगण द्वारा नित्य रुद्राभिषेक, श्री हनुमान चालीसा पाठ, संध्या आरती एवं अन्नदान सेवा निरंतर संपन्न होती है।',
  darshanHours: 'प्रातः 05:30 – दोपहर 12:30 · सायं 04:00 – रात्रि 09:30 बजे',
  contactPerson: 'श्री मनीष शर्मा जी',
};
