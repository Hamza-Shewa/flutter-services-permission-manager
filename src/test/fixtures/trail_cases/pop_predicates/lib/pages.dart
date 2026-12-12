class HomePage extends StatelessWidget { const HomePage({super.key}); Widget build(BuildContext c) => Container(); }
class LoginPage extends StatelessWidget { const LoginPage({super.key}); Widget build(BuildContext c) => Container(); }
class CartPage extends StatelessWidget { const CartPage({super.key}); Widget build(BuildContext c) => Container(); }
class DonePage extends StatelessWidget {
  const DonePage({super.key});
  Widget build(BuildContext context) => Column(children: [
    TextButton(onPressed: () => Navigator.pushNamedAndRemoveUntil(context, '/login', (route) => route.settings.name == '/cart'), child: Text('x')),
    TextButton(onPressed: () => Navigator.of(context).pushNamedAndRemoveUntil('/login', ModalRoute.withName('/')), child: Text('y')),
    TextButton(onPressed: () => Navigator.popUntil(context, (route) => route.settings.name == '/cart' || route.isFirst), child: Text('z')),
    TextButton(onPressed: () => Navigator.popUntil(context, (route) { return route.settings.name == '/cart'; }), child: Text('w')),
    TextButton(onPressed: () => Navigator.of(context).popUntil((r) => r.settings.name != '/cart'), child: Text('v')),
    TextButton(onPressed: () => Navigator.of(context).popUntil((r) => r.isFirst), child: Text('u')),
  ]);
}
