insert into public.treks (id,slug,name,state,altitude_ft,difficulty,season,days,nights,route,price_inr,active) values
(1,'kedarkantha','Kedarkantha','Uttarakhand',12500,'Easy to moderate','Dec to Apr',6,5,'Varanasi to Varanasi',8999,1),
(2,'hampta-pass','Hampta Pass','Himachal Pradesh',14100,'Moderate','Jun to Sep',4,3,'Manali to Manali',null,1),
(3,'valley-of-flowers','Valley of Flowers','Uttarakhand',11500,'Easy to moderate','Jul to Sep',5,4,'Haridwar to Haridwar',null,1),
(4,'kedarnath','Kedarnath','Uttarakhand',11755,'Moderate','May to Oct',4,3,'Haridwar to Haridwar',null,1),
(5,'triund','Triund','Himachal Pradesh',9350,'Easy','Mar to Jun, Sep to Nov',2,1,'McLeod Ganj to McLeod Ganj',null,1),
(6,'patalsu-peak','Patalsu Peak','Himachal Pradesh',13845,'Moderate','May to Jun, Sep to Oct',3,2,'Manali to Manali',null,1),
(7,'beas-kund','Beas Kund','Himachal Pradesh',12300,'Easy to moderate','May to Jun, Sep to Oct',4,3,'Manali to Manali',null,1),
(8,'brahmatal','Brahmatal','Uttarakhand',12250,'Easy to moderate','Dec to Mar',5,4,'Kathgodam to Kathgodam',null,1),
(9,'kuari-pass','Kuari Pass','Uttarakhand',12516,'Easy to moderate','Dec to Apr, Sep to Nov',5,4,'Haridwar to Haridwar',null,1),
(10,'dayara-bugyal','Dayara Bugyal','Uttarakhand',11800,'Easy to moderate','Apr to Jun, Sep to Mar',4,3,'Dehradun to Dehradun',null,1),
(11,'nag-tibba','Nag Tibba','Uttarakhand',9915,'Easy','Oct to Jun',2,1,'Dehradun to Dehradun',null,1),
(12,'manali-strangers-trip','Manali Strangers Trip','Himachal Pradesh',6700,'Easy','Dec to Feb',5,4,'Varanasi to Varanasi',8999,1),
(13,'roopkund','Roopkund','Uttarakhand',15750,'Moderate to difficult','May to Jun, Sep to Oct',8,7,'Kathgodam to Kathgodam',null,1),
(14,'har-ki-dun','Har Ki Dun','Uttarakhand',11700,'Easy to moderate','Apr to Jun, Sep to Nov',7,6,'Dehradun to Dehradun',null,1),
(15,'chadar','Chadar','Ladakh',11150,'Difficult','Jan to Feb',9,8,'Leh to Leh',null,1)
on conflict (id) do nothing;
insert into public.upcoming (k,title,tag,intro,start_date,end_date,reg_date,shown) values (11,'Manali Strangers Trip in New Year 2027','Travel with Strangers... Return with Friends','Start the New Year with strangers, mountains, friendship and unforgettable memories!','2026-12-29','2027-01-02','2026-12-15',1) on conflict (k) do nothing;