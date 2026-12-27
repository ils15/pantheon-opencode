# A bakery, from zero

Forno Marejá is a fictional sourdough bakery. Pantheon received six briefs covering different parts of a digital business, from branding to ordering and maintenance. Each exercise supplied its own files and acceptance criteria. [Project outputs](https://github.com/ils15/pantheon-opencode/tree/bakery-results)

## With Pantheon installed and without Pantheon

Both setups used DeepSeek V4.1 Flash in OpenCode. Each setup received the same six briefs and starting files, with four attempts per brief. With Pantheon installed, Zeus could call specialists and request review. Without Pantheon, a single OpenCode agent did the work.

| Job | With Pantheon | Without Pantheon, one agent |
|---|---:|---:|
| Brand | 2 of 4 | 4 of 4 |
| Website | 3 of 4 | 4 of 4 |
| API | 4 of 4 | 4 of 4 |
| Staff panel | 4 of 4 | 4 of 4 |
| Phone app | 4 of 4 | 3 of 4 |
| Coupons and inventory | 4 of 4 | 4 of 4 |
| **Ready to use** | **21 of 24** | **23 of 24** |
| Criteria met | 331 of 364 (91%) | 360 of 364 (99%) |
| Mean time per attempt | 11 min | 9 min |
| Mean cost per attempt | US$0.053 | US$0.051 |

The single agent delivered more usable logos and websites. Pantheon delivered more usable apps. The APIs tied on the initial checks. An additional permissions check showed that all four Pantheon APIs kept customer and staff access separate. One of the four single-agent APIs did the same. [Results for each attempt](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/results-2026-12-26.json)

## Brand

> Make the logo of my bakery, Forno Marejá. It is by the beach, and what we are known for is sourdough baked in a wood-fired oven. I want three SVG files: logo.svg with the symbol and the name, logo-escuro.svg to use on a dark background, and icone.svg with only the symbol, square, that can be recognized when very small, like on a phone. No outside images or fonts.

The project produced three SVGs for Forno Marejá: a primary logo, a version for dark backgrounds and a square icon that reads at small sizes.

![Examples of the bakery logos and icons](../assets/bakery/logo.webp)

## Website

> Make the site of my bakery, Forno Marejá. The details are in dados.md and the logo in the marca folder. I want a beautiful page, with the menu and prices, opening hours, address and a button to call on WhatsApp. It has to look good on a phone and open just by clicking index.html, with nothing to install and without the internet.

The page brought together the brand, menu, prices, hours, address and WhatsApp contact. It adapts to phones and can be opened locally.

![Examples of the Forno Marejá sites on phones](../assets/bakery/site-phone.webp)

## Ordering API

> I need my bakery's API to take orders: sign-up, sign-in, menu and orders, with a database. How it has to answer is in contrato.md and the products in produtos.json. It has to start with npm start, lose nothing if it restarts and not let one customer see another's order.

The contract and product catalog guided sign-up, sign-in and ordering. The API stores orders in the database and limits each customer to their own orders.

## Staff panel

> Make the panel the bakery's team will use at the counter to handle the orders. The API is ready in the api folder and explained in contrato.md, do not touch it. What has to be on the screen is in telas.md and the logo in the marca folder. It will be used on a computer and a tablet. [...]

The counter dashboard used the supplied API to track orders. The screen brief defined the interface for desktop and tablet.

![Examples of the staff dashboards with their order queues](../assets/bakery/panel.webp)

## Phone app

> Make an app for the bakery's customers to install on their phones and order. They see the menu, fill the cart, create an account or sign in, order and follow it. Without internet, the menu and the cart are still there, and the order cannot vanish or go twice. [...]

The app brought together the catalog, cart, account and order tracking. Customers can use the catalog and cart offline, and synchronization records the order once connectivity returns.

![Examples of the menus in the phone app](../assets/bakery/app.webp)

## Coupons and inventory

> The bakery already uses this system every day and there are real orders in the database, in the dados folder. I need two things. First, a discount coupon, as described in cupom.md, and the panel has to show the coupon and the discount on each order. Second, there is a bug: when two customers order the last cake at the same time, both get it. Fix that. Nothing that is already in the database can be lost or changed.

The change added coupons to orders and the dashboard, and accounted for simultaneous orders when reserving stock. Tests checked that existing orders were preserved.

![Examples of orders and discounts in the staff dashboard](../assets/bakery/coupon.webp)

## How the work was checked

The checks opened pages in a browser, used the controls, cut the connection and sent two orders for the final item in stock. They also checked the database after a restart and compared the displayed discount with the expected amount. Each brief therefore came with concrete behavior to demonstrate. [Exercise plan](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md) · [Measured results](measured.md)
